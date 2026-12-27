"""A platform can send a complete body in several ASGI frames, without a content length."""
import unittest
from unittest.mock import patch
from studio import cloud


class FunctionTest(unittest.IsolatedAsyncioTestCase):
    async def dispatch(self, chunks, *, headers=(), no_origin=False):
        data = iter(chunks)
        responses = []
        async def receive():
            chunk = next(data)
            return dict(type="http.request", body=chunk, more_body=chunk != chunks[-1])
        async def send(entry):
            responses.append(entry)
        base = [(b'host', b'kinetic.test'), (b'x-kinetic', b'1'),
                (b'content-type', b'application/json'), (b'transfer-encoding', b'chunked')]
        if not no_origin:
            base.append((b'origin', b'https://kinetic.test'))
        await cloud.serverless({"type":"http", "method":"POST", "path":"/api/fit",
                                "headers":[*base, *headers]}, receive, send)
        return responses[0]['status'], responses[1]['body']

    async def test_multi_chunk(self):
        with patch.object(cloud, '_fit', return_value=b'ZIP') as fit:
            self.assertEqual(await self.dispatch([b'{"kind":', b'"hf"}']), (200, b'ZIP'))
            fit.assert_called_once_with(b'{"kind":"hf"}')

    async def test_reject(self):
        with patch.object(cloud, '_fit') as fit:
            self.assertEqual((await self.dispatch([b'{}'], no_origin=True))[0], 403)
            self.assertEqual((await self.dispatch([b'{}'], headers=[(b'content-encoding',b'gzip')]))[0], 415)
            self.assertEqual((await self.dispatch([b'a'*(cloud.MAX_BODY+1)]))[0], 413)
            fit.assert_not_called()


class RefitTest(unittest.TestCase):
    def test_only_matching_training_ids_and_same_validation(self):
        from studio.tests.test_cloud import upload, raw
        import io
        import json
        import zipfile
        sample = upload(raw('v3.0'))

        def run(data):
            result = cloud._fit(json.dumps(data).encode())
            with zipfile.ZipFile(io.BytesIO(result)) as bundle:
                if 'review' in data:
                    self.assertIn(b'  review.json', bundle.read('SHA256SUMS'))
                    self.assertEqual(json.loads(bundle.read('review.json'))['decisions'], data['review']['decisions'])
                return json.loads(bundle.read('metrics.json'))

        m = run(sample)
        edit = dict(id=m['split']['train'][0], action='keep', language='hi-IN', operator='उठाओ',
                    instruction='Lift', excerpt='Lift object.')
        change = dict(snapshot=m['operator']['snapshot'], decisions=[edit])
        refit = run({**sample,'review':change})
        self.assertEqual(refit['split'],m['split'])
        self.assertEqual(refit['models'], m['models'])
        for bad in [dict(snapshot='wrong', decisions=[edit]),dict(decisions=[edit,edit]),
                    dict(decisions=[dict(edit,id=m['split']['validation'][0])]),
                    dict(decisions=[dict(edit,action='hold')]),dict(decisions=[dict(edit,language='xx')])]:
            with self.assertRaises(cloud.RequestError):
                run({**sample,'review':change|bad})
