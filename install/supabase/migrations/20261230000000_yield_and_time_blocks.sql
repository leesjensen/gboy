-- The "meta" recipe line (time or yield) splits into two types: "yield"
-- ("Serves 4", "Makes 2 dozen") and "time" ("Total time: 1 hour", "Takes 25
-- minutes"). A line that gives both is a yield. Lines that were never either
-- (the PDF extraction misread them) become what they are: fragments cut off
-- from the line before ("Slice and" / "serve.") are joined back to it, grain
-- ratios become notes, "Serve with:" a label, and serving instructions steps.

create function pg_temp.split_meta(p_blocks jsonb)
returns jsonb
language plpgsql
as $$
declare
  result jsonb := '[]'::jsonb;
  block jsonb;
  t text;
  kind text;
begin
  for block in select value from jsonb_array_elements(p_blocks) loop
    if block->>'type' is distinct from 'meta' then
      result := result || jsonb_build_array(block);
      continue;
    end if;
    t := block->>'text';
    kind := case
      when (t ~* '(^|[[:space:];,/(-])(serves|servings?|makes|yields?)\M'
            and t ~* '[0-9½¼¾⅓⅔]|\m(one|two|three|four|six|eight|ten|twelve|sixteen|twenty)|enough|dozen')
        or t ~* '^1/2 of this recipe yields' then 'yield'
      when t ~* '^(takes?\M|total time|prep\.? time|cook(ing)? time|roasting time|(un)?covered time)'
        and t ~* '[0-9]|hour' then 'time'
      when t ~* '^grain to liquid' then 'note'
      when t ~ ':$' then 'label'
      when (t ~ '^[a-z]' or t = 'Serve Pudding') and jsonb_array_length(result) > 0 then 'join'
      else 'step'
    end;
    if kind = 'join' then
      result := jsonb_set(result, array[(jsonb_array_length(result) - 1)::text, 'text'],
        to_jsonb(rtrim(result->-1->>'text') || ' ' || t));
    else
      result := result || jsonb_build_array(jsonb_build_object('type', kind, 'text', t));
    end if;
  end loop;
  return result;
end;
$$;

update public.recipes
set blocks = pg_temp.split_meta(blocks)
where blocks @> '[{"type": "meta"}]';
