-- 0015: Ensure private.canonicalize_url sorts query parameters using byte-order ("C" collation)
-- to match Python's ASCII sort in text_hygiene.canonicalize_url().

create or replace function private.canonicalize_url(raw_url text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text;
  parts text[];
  scheme text;
  authority text;
  path_part text;
  query_part text;
  filtered_params text[];
  sorted_query text;
begin
  if raw_url is null then
    return '';
  end if;

  cleaned := btrim(raw_url);
  if cleaned = '' then
    return '';
  end if;

  cleaned := split_part(cleaned, '#', 1);

  if cleaned !~* '^https?://' then
    cleaned := 'https://' || cleaned;
  end if;

  parts := regexp_match(cleaned, '^(https?)://([^/?#]+)([^?#]*)(?:\?(.*))?$', 'i');
  if parts is null then
    return lower(cleaned);
  end if;

  scheme := lower(parts[1]);
  authority := lower(parts[2]);

  if scheme = 'http' and authority like '%:80' then
    authority := left(authority, length(authority) - 3);
  elsif scheme = 'https' and authority like '%:443' then
    authority := left(authority, length(authority) - 4);
  end if;

  path_part := regexp_replace(coalesce(parts[3], ''), '/+$', '');
  query_part := parts[4];

  if query_part is null or query_part = '' then
    return scheme || '://' || authority || path_part;
  end if;

  select array_agg(kv order by btrim(lower(split_part(kv, '=', 1))) collate "C", kv collate "C")
    into filtered_params
    from unnest(string_to_array(query_part, '&')) as kv
   where kv <> ''
     and btrim(lower(split_part(kv, '=', 1))) <> ''
     and btrim(lower(split_part(kv, '=', 1))) not like 'utm\_%' escape '\'
     and btrim(lower(split_part(kv, '=', 1))) not in (
       'fbclid', 'gclid', 'dclid', 'msclkid',
       'mc_cid', 'mc_eid',
       'igshid', 'igsh', 'si',
       'ref', 'ref_src', 'ref_url',
       'yclid', '_ga', '_gl', 'spm',
       'is_from_webapp', 'sender_device'
     );

  if filtered_params is null or array_length(filtered_params, 1) is null then
    return scheme || '://' || authority || path_part;
  end if;

  sorted_query := array_to_string(filtered_params, '&');
  return scheme || '://' || authority || path_part || '?' || sorted_query;
end;
$$;
