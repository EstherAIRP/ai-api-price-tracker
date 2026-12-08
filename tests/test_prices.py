import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import prices

NOW = prices.iso_time()


class PriceParserTests(unittest.TestCase):
    def test_price_units_and_reject_nonfinite(self):
        self.assertEqual(prices.price('0.00000125', per_token=True), 1.25)
        self.assertEqual(prices.price('3.2'), 3.2)
        self.assertEqual(prices.price('NaN'), None)
        self.assertEqual(prices.price('-5'), None)
        self.assertEqual(prices.price('Infinity'), None)

    def test_context_window_value_validation(self):
        self.assertEqual(prices.token_limit(131072), 131072)
        self.assertEqual(prices.token_limit(200000), 200000)
        self.assertIsNone(prices.token_limit(None))
        self.assertIsNone(prices.token_limit(0))
        self.assertIsNone(prices.token_limit(-1))
        self.assertIsNone(prices.token_limit(True))
        self.assertIsNone(prices.token_limit(0.5))
        self.assertIsNone(prices.token_limit(10**12))

    def test_strict_canonical_model(self):
        self.assertEqual(prices.normalized_id('x-ai/grok-4'), 'xai/grok-4')
        self.assertEqual(prices.normalized_id('gpt-5', provider='openai'), 'openai/gpt-5')
        self.assertIsNone(prices.normalized_id('other/gpt-5'))
        self.assertIsNone(prices.normalized_id('together/gpt-5'))
        self.assertIsNone(prices.normalized_id('random/insecure-model'))

    def test_catalog_parser_limits_sources(self):
        sample = {
            'openai': {'name':'OpenAI','models':{
                'gpt-5':{'name':'GPT-5','limit':{'context':128000,'input':100000,'output':16384},'cost':{'input':1.25,'output':10}},
                'audio-model':{'cost':{'input':1.5,'output':2}},
            }},
            'openrouter': {'name':'OpenRouter','models':{
                'openai/gpt-5':{'canonical_model_id':'openai/gpt-5','cost':{'input':2,'output':11}},
            }},
            'not-allowed': {'name':'Bad Provider','models':{
                'openai/gpt-5':{'cost':{'input':0,'output':1}},
            }},
        }
        quotes = prices.parse_catalog(sample, NOW)
        self.assertEqual(len(quotes), 2)
        official = [q for q in quotes if q['provider'] == 'OpenAI'][0]
        self.assertEqual(official['model_id'], 'openai/gpt-5')
        self.assertEqual(official['provider_type'], 'official_channel')
        self.assertEqual(official['verification'], 'community_catalog')
        self.assertEqual(official['context_window_tokens'], 128000)
        self.assertEqual(official['max_output_tokens'], 16384)
        self.assertIsNone(next(q for q in quotes if q['provider']=='OpenRouter')['context_window_tokens'])

    def test_openrouter_unit_conversion(self):
        sample = {'data':[
            {'id':'anthropic/claude-sonnet-4','name':'Claude Sonnet',
             'context_length':200000, 'top_provider':{'context_length':131072,'max_completion_tokens':16384},
             'pricing':{
                'prompt':'0.000003','completion':'0.000015'}},
            {'id':'openai/gpt-free','name':'Free','pricing':{
                'prompt':'0','completion':'0'}},
            {'id':'other/not-target','pricing':{'prompt':'1','completion':'1'}},
        ]}
        rows = prices.parse_openrouter(sample, NOW)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]['input_usd_m'],3.0)
        self.assertEqual(rows[0]['output_usd_m'],15.0)
        self.assertEqual(rows[0]['verification'],'provider_api')
        self.assertEqual(rows[0]['context_window_tokens'],131072)
        self.assertEqual(rows[0]['max_output_tokens'],16384)
        self.assertIsNone(rows[1]['context_window_tokens'])
        self.assertEqual(rows[1]['input_usd_m'],0)

    def test_abnormal_changes(self):
        old = {'input_usd_m':1.0,'output_usd_m':5.0}
        self.assertTrue(prices.is_anomaly(old,{'input_usd_m':0,'output_usd_m':5.0}))
        self.assertFalse(prices.is_anomaly(old,{'input_usd_m':0.75,'output_usd_m':4.0}))
        self.assertTrue(prices.is_anomaly(old,{'input_usd_m':10,'output_usd_m':5.0}))


class PublishTests(unittest.TestCase):
    def test_publish_retains_valid_previous_and_records_changes(self):
        with tempfile.TemporaryDirectory() as t:
            base = Path(t)
            stage = base/'data'/'staging.json'
            pub = base/'site'/'data'/'prices.json'
            hist = base/'site'/'data'/'history.json'
            original = prices.make_quote('OpenAI','openai/gpt-5','GPT-5',1.0,5.0,
                source='Models.dev（社群彙整）', source_url='https://models.dev', collected_at=NOW)
            new = dict(original, input_usd_m=1.2, output_usd_m=4.5,
                       context_window_tokens=128000,max_output_tokens=16384)
            prices.write_json(pub,{'quotes':[original]})
            prices.write_json(stage, {'collected_at':prices.iso_time(),'quotes':[new],
                                      'sources':[{'name':'Models.dev','ok':True,'count':1}]})
            with patch.object(prices,'STAGING',stage),patch.object(prices,'PUBLISHED',pub),patch.object(prices,'HISTORY',hist):
                prices.publish()
            result = json.loads(pub.read_text('utf-8'))
            self.assertEqual(result['quotes'][0]['input_usd_m'],1.2)
            self.assertEqual(result['quotes'][0]['context_window_tokens'],128000)
            self.assertEqual(len(json.loads(hist.read_text('utf-8'))['events']),1)
            prices.write_json(stage, {'collected_at':prices.iso_time(),
                                      'quotes':[dict(original, input_usd_m=0.01)],
                                      'sources':[{'name':'Models.dev','ok':True}]})
            with patch.object(prices,'STAGING',stage),patch.object(prices,'PUBLISHED',pub),patch.object(prices,'HISTORY',hist):
                prices.publish()
            result = json.loads(pub.read_text('utf-8'))
            self.assertEqual(result['quotes'][0]['input_usd_m'],1.2)
            self.assertEqual(result['quotes'][0]['status'],'anomaly_hold')
            self.assertEqual(len(result['anomalies']),1)

    def test_reject_old_staging(self):
        with tempfile.TemporaryDirectory() as t:
            path = Path(t)/'staging.json'
            old = (prices.now_taipei() - dt.timedelta(days=3)).isoformat()
            prices.write_json(path,{'collected_at':old,'quotes':[{'id':'a'}]})
            with patch.object(prices,'STAGING',path):
                with self.assertRaisesRegex(RuntimeError,'stale'):
                    prices.publish()




class MistralTests(unittest.TestCase):
    def test_full_entry_uses_exact_catalog_identity_for_direct_prices(self):
        raw = 'mistralai/mistral-large-4-0'
        canonical = 'mistral/mistral-large-4'
        catalog = {'openrouter': {'models': {
            raw: {'canonical_model_id': canonical,
                  'cost': {'input': 1, 'output': 3},
                  'limit': {'context': 32000, 'output': 8000}},
        }}}
        router = {'data': [
            {'id': raw, 'pricing': {'prompt': '0.000002', 'completion': '0.000004'},
             'top_provider': {'context_length': 128000, 'max_completion_tokens': 16000}},
            {'id': raw + ':free', 'pricing': {'prompt': '0', 'completion': '0'}},
            {'id': 'mistralai/mistral-large-latest',
             'pricing': {'prompt': '0.000003', 'completion': '0.000005'}},
        ]}
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            stage, published, history = (base / name for name in ('stage.json', 'pub.json', 'hist.json'))
            with patch.object(prices, 'STAGING', stage), patch.object(prices, 'PUBLISHED', published), \
                    patch.object(prices, 'HISTORY', history), patch('sys.argv', ['prices.py', 'full']), \
                    patch.object(prices, 'fetch_json', side_effect=[catalog, router]):
                prices.main()
            rows = json.loads(published.read_text('utf-8'))['quotes']
            self.assertEqual(len(rows), 3)
            direct = next(row for row in rows if row['model_id'] == canonical)
            self.assertEqual(direct['source'], 'OpenRouter API')
            self.assertEqual((direct['input_usd_m'], direct['output_usd_m']), (2, 4))
            self.assertEqual((direct['context_window_tokens'], direct['max_output_tokens']), (128000, 16000))
            self.assertEqual(direct['source_url'], 'https://openrouter.ai/' + raw)
            self.assertEqual({row['model_id'] for row in rows}, {
                canonical, 'mistral/mistral-large-4-0:free', 'mistral/mistral-large-latest'})

    def test_full_entry_direct_prices_survive_catalog_failure_or_invalid_mapping(self):
        raw = 'mistralai/mistral-large-4-0'
        router = {'data': [
            {'id': raw, 'pricing': {'prompt': '0.000002', 'completion': '0.000004'}},
            {'id': 'mistralai/mistral-embed',
             'pricing': {'prompt': '0.000001', 'completion': '0'}},
        ]}
        for bad_mapping in ('openai/gpt-test', 'mistral/mistral-embed', None, {}, 'unknown/model'):
            catalog = {'openrouter': {'models': {
                raw: {'canonical_model_id': bad_mapping},
                'mistralai/mistral-embed': {'canonical_model_id': 'mistral/mistral-large-4'},
            }}}
            for source in (catalog, RuntimeError('catalog unavailable')):
                with self.subTest(mapping=bad_mapping, source=type(source).__name__), \
                        tempfile.TemporaryDirectory() as temp:
                    base = Path(temp)
                    stage, published, history = (base / name for name in ('stage.json', 'pub.json', 'hist.json'))
                    with patch.object(prices, 'STAGING', stage), patch.object(prices, 'PUBLISHED', published), \
                            patch.object(prices, 'HISTORY', history), patch('sys.argv', ['prices.py', 'full']), \
                            patch.object(prices, 'fetch_json', side_effect=[source, router]):
                        prices.main()
                    rows = json.loads(published.read_text('utf-8'))['quotes']
                    self.assertEqual(len(rows), 1)
                    self.assertEqual(rows[0]['model_id'], 'mistral/mistral-large-4-0')
                    self.assertEqual(rows[0]['source'], 'OpenRouter API')

    def test_mistral_ids_keep_versions_and_require_explicit_identity(self):
        for model in ('mistral-large-latest', 'ministral-8b-2512',
                      'codestral-2508', 'magistral-medium-latest',
                      'mixtral-8x7b-instruct', 'pixtral-large-2502',
                      'devstral-small-2507', 'open-mistral-7b'):
            with self.subTest(model=model):
                canonical = 'mistral/' + model
                self.assertEqual(prices.normalized_id(model, provider='mistral'), canonical)
                self.assertEqual(prices.normalized_id('mistralai/' + model), canonical)
                self.assertEqual(prices.family_from_id(canonical), 'Mistral')
        self.assertEqual(prices.normalized_id('mistralai/mistral-large:free'),
                         'mistral/mistral-large:free')
        self.assertNotEqual(prices.normalized_id('mistralai/mistral-large-latest'),
                            prices.normalized_id('mistralai/mistral-large-2512'))
        self.assertIsNone(prices.normalized_id('codestral-2508'))
        self.assertIsNone(prices.normalized_id('other/mistral-large-latest'))
        self.assertIsNone(prices.normalized_id('deepseek-v4-test', provider='mistral'))
        for model in ('mistral-embed', 'mistral-embed-latest', 'codestral-embed-2505',
                      'mistral-ocr-latest', 'mistral-moderation-latest',
                      'voxtral-small-latest', 'voxtral-mini-tts-latest'):
            with self.subTest(excluded=model):
                self.assertIsNone(prices.normalized_id(model, provider='mistral'))
                self.assertIsNone(prices.normalized_id('mistralai/' + model))

    def test_catalog_mistral_quotes_preserve_source_identity_and_limits(self):
        # Deliberately omit type: Models.dev also publishes embedding/OCR this way.
        models = {model: {'name': model, 'cost': {'input': 1, 'output': 3},
                         'limit': {'context': 128000, 'output': 32000}}
                  for model in ('mistral-large-latest', 'ministral-8b-2512',
                                'codestral-2508', 'magistral-medium-latest',
                                'mistral-embed', 'codestral-embed-2505',
                                'mistral-ocr-latest', 'voxtral-small-latest',
                                'deepseek-v4-test', 'zai-glm-test')}
        models['mistral-small-bad-price'] = {'cost': {'input': None, 'output': 3}}
        models['mistral-small-embedding-type'] = {'type': 'embedding',
                                                'cost': {'input': 1, 'output': 3}}
        sample = {
            'mistral': {'name': 'Mistral', 'models': models},
            'openrouter': {'models': {
                'mistralai/codestral-2508': {'cost': {'input': 2, 'output': 4}},
                'vendor/name-only': {'name': 'Codestral 25.08',
                                     'cost': {'input': 2, 'output': 4}},
                'vendor/explicit': {'canonical_model_id': 'mistral/codestral-2508',
                                    'cost': {'input': 3, 'output': 5}},
            }},
        }
        rows = prices.parse_catalog(sample, NOW)
        official = [row for row in rows if row['provider'] == 'Mistral']
        self.assertEqual(len(official), 4)
        self.assertEqual(len(rows), 6)
        for row in official:
            self.assertEqual(row['family'], 'Mistral')
            self.assertEqual(row['provider_type'], 'official_channel')
            self.assertEqual(row['verification'], 'community_catalog')
            self.assertEqual(row['source_url'], 'https://models.dev/providers/mistral/')
            self.assertEqual(row['official_reference'],
                             'https://docs.mistral.ai/inference/pricing?currency=usd')
            self.assertEqual(row['context_window_tokens'], 128000)
            self.assertEqual(row['max_output_tokens'], 32000)
        peers = [row for row in rows if row['model_id'] == 'mistral/codestral-2508']
        self.assertEqual({row['provider'] for row in peers}, {'Mistral', 'OpenRouter'})
        self.assertEqual({row['id'] for row in peers},
                         {'mistral::mistral/codestral-2508',
                          'openrouter::mistral/codestral-2508'})
        self.assertEqual(next(row for row in peers if row['provider'] == 'OpenRouter')
                         ['provider_type'], 'third_party')

    def test_openrouter_mistral_units_and_non_text_exclusions(self):
        payload = {'data': [
            {'id': 'mistralai/codestral-2508',
             'pricing': {'prompt': '0.000002', 'completion': '0.000004'},
             'context_length': 256000,
             'top_provider': {'context_length': 128000, 'max_completion_tokens': 16000}},
            {'id': 'mistralai/mistral-large:free',
             'pricing': {'prompt': '0', 'completion': '0'}},
            {'id': 'mistralai/mistral-embed',
             'pricing': {'prompt': '0.000001', 'completion': '0'}},
            {'id': 'mistralai/voxtral-small-latest',
             'pricing': {'prompt': '0.000001', 'completion': '0.000003'}},
        ]}
        rows = prices.parse_openrouter(payload, NOW)
        self.assertEqual(len(rows), 2)
        row = rows[0]
        self.assertEqual(row['id'], 'openrouter::mistral/codestral-2508')
        self.assertEqual((row['input_usd_m'], row['output_usd_m']), (2, 4))
        self.assertEqual(row['verification'], 'provider_api')
        self.assertEqual(row['source_url'], 'https://openrouter.ai/mistralai/codestral-2508')
        self.assertEqual((row['context_window_tokens'], row['max_output_tokens']), (128000, 16000))
        self.assertEqual(rows[1]['model_id'], 'mistral/mistral-large:free')
        self.assertEqual(rows[1]['input_usd_m'], 0)

    def test_full_entry_keeps_mistral_on_missing_source_and_holds_anomaly(self):
        catalog = {'mistral': {'models': {
            'codestral-2508': {'cost': {'input': 1, 'output': 3}}
        }}}
        router = {'data': [{'id': 'openai/gpt-test',
                           'pricing': {'prompt': '0.000001', 'completion': '0.000003'}}]}
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            stage, published, history = (base / name for name in ('stage.json', 'pub.json', 'hist.json'))
            with patch.object(prices, 'STAGING', stage), patch.object(prices, 'PUBLISHED', published), \
                    patch.object(prices, 'HISTORY', history), patch('sys.argv', ['prices.py', 'full']):
                with patch.object(prices, 'fetch_json', side_effect=[catalog, router]):
                    prices.main()
                first = json.loads(published.read_text('utf-8'))
                original = next(row for row in first['quotes'] if row['provider'] == 'Mistral')
                self.assertEqual(original['status'], 'current')
                self.assertEqual(original['id'], 'mistral::mistral/codestral-2508')
                self.assertIn(original['id'], {row['id'] for row in json.loads(history.read_text('utf-8'))['events']})

                # Run again in the same directory: missing provider retains its last price.
                with patch.object(prices, 'fetch_json', side_effect=[{'mistral': {'models': {}}}, router]):
                    prices.main()
                second = json.loads(published.read_text('utf-8'))
                held = next(row for row in second['quotes'] if row['id'] == original['id'])
                self.assertEqual(held['status'], 'stale')
                self.assertEqual((held['input_usd_m'], held['output_usd_m']), (1, 3))
                self.assertEqual(next(row for row in second['quotes'] if row['provider'] == 'OpenRouter')['status'], 'current')

                with patch.object(prices, 'fetch_json', side_effect=[RuntimeError('source unavailable'), router]):
                    prices.main()
                failed = json.loads(published.read_text('utf-8'))
                self.assertFalse(failed['sources'][0]['ok'])
                self.assertEqual(next(row for row in failed['quotes'] if row['id'] == original['id'])['status'], 'stale')

                catalog['mistral']['models']['codestral-2508']['cost']['input'] = 10
                with patch.object(prices, 'fetch_json', side_effect=[catalog, router]):
                    prices.main()
                final = json.loads(published.read_text('utf-8'))
                held = next(row for row in final['quotes'] if row['id'] == original['id'])
                self.assertEqual(held['status'], 'anomaly_hold')
                self.assertEqual(held['input_usd_m'], 1)
                self.assertEqual(final['anomalies'][0]['id'], original['id'])

if __name__ == '__main__':
    unittest.main()
