# File uploads: Active Storage in the Durable Object database

`has_one_attached` and `has_many_attached` work as in any Rails app. Each file is one row of `durable_files`, next to
the app's own tables, so no R2 bucket is needed.

- `ruby/active_storage/service/durable_service.rb` is the storage service. Bytes cross to JavaScript through the
  virtual file `/__host/blob`, not as base64 in JSON, which cost enough extra copies in Ruby to exceed 128 MB.
- `ruby/durable_sqlite/files.rb` is what it stores with. An app that keeps files on disk can use it directly, as
  `apps/redmine/config/initializers/durable_attachments.rb` does.
- `ruby/durable_storage.rb` keeps an uploaded file in the virtual `/tmp`, which is JavaScript's memory, until the request
  ends. Rack reads the request in small pieces, so Ruby never holds a whole upload. It also runs streaming controllers without their thread, the way Rails' own controller tests do. A streamed response is therefore sent whole at its end.
- Both kinds of Rails URL work. The demo uses the proxy controller, whose stable URLs browsers may cache for good.
  Redirect URLs lead to Rails' disk controller, so an app's access checks there apply. It also answers byte ranges.
- Deleting is a background job, see `docs/jobs.md`.

## Limits

| What | Limit | Where |
|---|---|---|
| Request body | 3 MiB, then a plain 413 | `src/body.mjs` |
| Image in the demo app | 2 MB each, 20 MB per user, 500 MB in total | `railsapp/app/models/concerns/image_upload.rb` |
| Database row | 8 MB (Cloudflare) | |
| Storage on the Free plan | 5 GB per account; Cloudflare's pages disagree on whether one object may hold 1 or 10 GB | |

Memory is what keeps the body limit low: Ruby's memory never shrinks, and serving a file still loads all of it.
`collect_bulk` in `src/boot.rb` runs a GC after bulky requests and stored files, because Ruby counts objects rather than
bytes. With it, the demo's memory levels off below 80 MiB. `tools/snapshot/storagecheck.mjs` checks that, and `tools/upload-stress.mjs URL`
tries it on a real deployment.

## Differences from Rails

- Direct uploads are off. Rails leaves that endpoint open to everyone, and each call stores a row.
- No variants, previews or image dimensions: those run native programs. The demo app's page redraws a photo before
  sending it (`railsapp/app/javascript/shrink_image.js`), which fits it under the limit and drops metadata such as
  the location. The server does not check for metadata, so GIFs and uploads made without the page's script keep theirs.
  An animated WebP becomes a still image.
- Accept only `ActionDispatch::Http::UploadedFile` from a form, as `PostsController` does. Rails also takes a string
  as the id of a stored file, and that id is part of every image's URL.
