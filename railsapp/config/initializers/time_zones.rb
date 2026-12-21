# Eager loading would parse every zone definition into the snapshot; they ship as files and load on first use.
Rails.application.config.eager_load_namespaces.delete(TZInfo)
