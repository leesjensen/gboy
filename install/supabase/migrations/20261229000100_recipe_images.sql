-- Original photos of recipes added with "Add from a photo" (#/import), kept so
-- the recipe page can show the original next to the transcription. Photos
-- live in the public storage bucket recipe-images, one folder per recipe
-- (<recipe-id>/<uuid>.jpg); recipes.source_image holds the path in the bucket.
-- Everyone can view them, like the recipes; only recipe admins can add or
-- remove them.

alter table public.recipes
  add column source_image text check (char_length(source_image) between 1 and 300);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recipe-images', 'recipe-images', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- A public bucket serves files by URL without a policy; these cover writes.
-- The first folder of the path is the recipe id, checked against the
-- caller's grants the same way as the recipes table.
create policy "Recipe admins add recipe images"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'recipe-images' and public.has_role('admin', 'recipe/' || (storage.foldername(name))[1]));

create policy "Recipe admins replace recipe images"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'recipe-images' and public.has_role('admin', 'recipe/' || (storage.foldername(name))[1]))
  with check (bucket_id = 'recipe-images' and public.has_role('admin', 'recipe/' || (storage.foldername(name))[1]));

create policy "Recipe admins remove recipe images"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'recipe-images' and public.has_role('admin', 'recipe/' || (storage.foldername(name))[1]));

-- Listing a folder (to clean up when a recipe is deleted) needs select.
create policy "Recipe admins list recipe images"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'recipe-images' and public.has_role('admin', 'recipe/' || (storage.foldername(name))[1]));
