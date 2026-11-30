-- Read-only search, respects existing authenticated RLS.
CREATE OR REPLACE FUNCTION public.search_ecount_products(search_term text)
RETURNS TABLE(prod_cd text, prod_des text, size_des text, unit text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
 WITH q AS (SELECT lower(btrim(search_term)) AS term),
 pattern AS (SELECT term, '%' || replace(replace(replace(term, chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_') || '%' AS pat FROM q)
 SELECT p.prod_cd,p.prod_des,p.size_des,p.unit
 FROM public.ecount_products p CROSS JOIN pattern q
 WHERE length(q.term) BETWEEN 1 AND 100 AND (
 lower(p.prod_cd) LIKE q.pat OR lower(p.prod_des) LIKE q.pat OR lower(p.size_des) LIKE q.pat)
 ORDER BY CASE WHEN lower(p.prod_cd)=q.term THEN 0 WHEN lower(p.prod_cd) LIKE q.pat THEN 1 ELSE 2 END,p.prod_cd
 LIMIT 50;
$$;
REVOKE ALL ON FUNCTION public.search_ecount_products(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_ecount_products(text) TO authenticated;
NOTIFY pgrst, 'reload schema';
