import unittest
from order_mapping import verified_codes

class MappingTests(unittest.TestCase):
    def test_codes(self):
        self.assertEqual(verified_codes({"project":"Test","projectCode":"00665","ourContact":"Test","ourContactCode":"00083"}), {"PJT_CD":"00665","EMP_CD":"00083"})
    def test_blank(self):
        self.assertEqual(verified_codes({}), {"PJT_CD":"","EMP_CD":""})
    def test_invalid(self):
        for header in ({"project":"Test"}, {"projectCode":"00665"}, {"ourContact":"Test","ourContactCode":83}, {"project":"Test","projectCode":"1"*15}, {"ourContact":"Test","ourContactCode":"1"*31}, {"project":"Test","projectCode":" 00665"}):
            with self.subTest(header=header), self.assertRaises(ValueError):
                verified_codes(header)

if __name__ == "__main__":
    unittest.main()
