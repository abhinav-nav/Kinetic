"""Compare browser timing calculations against raw state columns and saved evidence."""
import csv
import hashlib
import io
import json
from pathlib import Path
from statistics import median
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / 'public/assets'
SCRIPT = """
import {readFileSync} from 'node:fs'
import {fieldData} from './src/field.ts'
import {attach} from './src/mining.ts'
import {timingJSON} from './src/gripTiming.ts'
for(const key of ['ur5','so101','d1v1']){
 const bytes=readFileSync('public/assets/field-'+key+'.json')
 const d=fieldData(JSON.parse(bytes),key)
 await attach(d,new Uint8Array(bytes).buffer,key)
 console.log(JSON.stringify([key,JSON.parse(await timingJSON(d))]))
}
"""


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def measure(g, close, wrist, opening, previous):
    """Reproduce the two robust reference levels and crossing samples."""
    if opening-close < 5:
        return 'brief', None, None, None
    starts = range(max(previous, close-15), close-2)
    end = min(opening, close+45)
    high, peak = max((median(g[i:i+3]), i) for i in starts)
    low = min(median(g[i:i+3]) for i in range(close, end-2))
    if high-low <= .1*(max(g)-min(g)):
        return 'shallow', None, None, None
    def crossing(fraction):
        threshold = high - fraction*(high-low)
        streak = 0
        for n in range(peak, end):
            streak = streak+1 if g[n] <= threshold else 0
            if streak == 3:
                return n-2
    values = dict(high=high, low=low, baseline=peak, atImage=g[wrist], fraction=(high-g[wrist])/(high-low))
    return None, values, crossing(.5), crossing(.9)


class TimingCheck(unittest.TestCase):
    def validate(self, key, report, saved):
        source = report['source']
        data = (ASSETS/f'field-{key}.json').read_bytes()
        pack = json.loads(data)
        self.assertEqual(report['version'], 'kinetic.grip-timing.v1')
        self.assertEqual(source['manifestSha256'], digest(data))
        self.assertEqual(source['csvSha256'], digest(pack['csv'].encode()))
        self.assertEqual(source['run'], saved['id'])
        index = pack['states'].index('gripper' if key == 'ur5' else 'gripper.pos')
        self.assertEqual(source['state']['index'], index)
        column = f'observation.state.{index}'
        samples = {}
        for row in csv.DictReader(io.StringIO(pack['csv'])):
            samples.setdefault(int(row['episode_index']), []).append(float(row[column]))
        checks = iter(report['rows'])
        measured, before, count = 0, 0, 0
        for clip, label in zip(pack['episodes'], saved['labels'][key], strict=True):
            previous = 0
            for order, event in enumerate(label['events']):
                entry = next(checks)
                count += 1
                c, w, o = (event[k] for k in ('close', 'frame', 'open'))
                self.assertEqual((entry['episode'], entry['order'], entry['close'], entry['wrist'], entry['open']),
                                 (clip['id'], order, c, w, o))
                view = pack['cameras'].index('handeye' if key == 'so101' else 'wrist')
                camera = clip['cameras'][view]
                self.assertEqual(entry['image']['clipSha256'], digest((ASSETS/camera['file']).read_bytes()))
                self.assertEqual(entry['image']['sourceFrame'], camera['first']+w)
                self.assertEqual(entry['image']['clef'], dict(id=event['model']['id'], color=event['color']))
                reason, span, half, late = measure(samples[clip['id']], c, w, o, previous)
                self.assertEqual(entry['travel'], dict(reason=reason, range=span, half=half, late=late))
                if reason is None:
                    self.assertTrue(half <= late < o)
                    measured += 1
                    before += w < half
                previous = o
        self.assertEqual(list(checks), [])
        self.assertEqual(report['summary'], dict(intervals=count, measured=measured, beforeHalf=before, limited=count-measured))
        return count

    def test_all_recorded_grips(self):
        run = json.loads((ROOT/'src/mined.json').read_text())
        lines = subprocess.check_output(['node', '--import', 'tsx', '--input-type=module', '-e', SCRIPT], cwd=ROOT, text=True)
        reports = dict(json.loads(line) for line in lines.splitlines())
        self.assertEqual(set(reports), {'ur5', 'so101', 'd1v1'})
        self.assertEqual(sum(self.validate(k, r, run) for k,r in reports.items()), 178)


if __name__ == '__main__':
    unittest.main()
