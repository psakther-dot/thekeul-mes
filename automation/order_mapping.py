"""Offline-only mapping helper. Call after existing project/employee master validation."""
def verified_codes(header):
    result = {}
    for name_key, code_key, field, limit in (
        ("project", "projectCode", "PJT_CD", 14),
        ("ourContact", "ourContactCode", "EMP_CD", 30),
    ):
        name = header.get(name_key) or ""
        code = header.get(code_key) or ""
        if not isinstance(name, str) or not isinstance(code, str):
            raise ValueError("Invalid mapping type")
        if bool(name.strip()) != bool(code.strip()):
            raise ValueError("Incomplete mapping")
        if code != code.strip() or len(code) > limit:
            raise ValueError("Invalid mapping code")
        result[field] = code
    return result
