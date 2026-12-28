"""The optimizer seed must not change the held-out recording groups."""
import unittest

from studio.reference.paired_review import compare


class PairedReviewTest(unittest.TestCase):
    def test_two_seeds_same_membership(self):
        for seed in (42, 43):
            with self.subTest(seed=seed):
                result = compare(seed)
                self.assertEqual(result["seed"], seed)
                self.assertEqual(result["validation_frames"], 4043)
                self.assertEqual(result["curated_if_held"], 14181)
                self.assertEqual(result["curated_if_released"], 14703)
                self.assertEqual(result["delta"], result["released"] - result["held"])
                for model in ("unfiltered", "held", "released"):
                    self.assertGreater(result[model], 0)
                    self.assertLess(result[model], 1)

    def test_only_held_training_episodes_can_be_restored(self):
        for episode in [0, 52, -1, 500]:
            with self.subTest(episode=episode), self.assertRaisesRegex(ValueError, "held in the original"):
                compare(42, episode)
