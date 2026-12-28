import unittest

import numpy as np

from studio.reference.aloha_study import select_filter


class AlohaStudyTest(unittest.TestCase):
    def test_selection_cannot_use_validation_action_magnitudes(self):
        examples = [dict(id=i, action=np.zeros((50, 14))) for i in range(12)]
        examples[4]["action"][::2] = 1
        a = select_filter(examples, [0, 1], 0)
        self.assertEqual(a[0], [4])
        self.assertEqual(len(a[1]), 1)
        self.assertFalse({0, 1}.intersection(a[1]))
        examples[0]["action"][::2] = 1e10
        self.assertEqual(a, select_filter(examples, [0, 1], 0))
