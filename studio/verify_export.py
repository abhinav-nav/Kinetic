"""Check Kinetic downloads and replay logged previews without executing bundled code."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path
import tempfile
from zipfile import ZipFile

import numpy as np

from .predict import load, predict


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(path):
    """Check internal consistency. The manifest does not establish who made a file."""
    with ZipFile(path) as z:
        members = z.infolist()
        names = {m.filename for m in members}
        require(len(members) == len(names) <= 16 and sum(m.file_size for m in members) <= 32 << 20,
                'Duplicate entries or oversized export')
        lines = z.read('SHA256SUMS').decode().splitlines()
        checks = [line.split() for line in lines]
        require(len(checks) == len(names) - 1 and {name for _, name in checks} == names - {'SHA256SUMS'},
                'Incomplete manifest')
        for digest, name in checks:
            require(sha256(z.read(name)).hexdigest() == digest, 'File digest mismatch')
        report = json.loads(z.read('metrics.json'))
        preview = report['preview']
        train = set(report['split']['train'])
        validation = set(report['split']['validation'])
        require(train and validation and train.isdisjoint(validation) and preview['episode'] in validation,
                'Inconsistent preview split')
        if 'operator' in report:
            index = report['operator']
            require({row['id'] for row in index['training']} == train, 'Training index mismatch')
            ids = [edit['id'] for edit in index['decisions']]
            require(set(ids) <= train and len(set(ids)) == len(ids), 'Invalid training selection')
            if ids or 'review.json' in names:
                require(index == json.loads(z.read('review.json')), 'Review mismatch')
        results = {}
        with tempfile.TemporaryDirectory() as root:
            for key, name in [('curated', 'policy.npz'), ('unfiltered', 'unfiltered.npz')]:
                checkpoint = Path(root) / name
                checkpoint.write_bytes(z.read(name))
                actual = predict(load(checkpoint), preview['states'])
                expected = np.array(preview[key], dtype=float)
                require(actual.shape == expected.shape and np.isfinite(expected).all()
                        and np.allclose(actual, expected, atol=1e-6, rtol=1e-5), 'Prediction mismatch')
                results[key] = dict(values=actual.size, max_error=float(np.abs(actual - expected).max()))
        return results


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('exports', nargs='+', type=Path)
    for archive in parser.parse_args().exports:
        print(archive.name, json.dumps(verify(archive)))
