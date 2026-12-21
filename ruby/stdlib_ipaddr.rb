# wasmify-rails replaces IPAddr with a stub that cannot compare addresses, which request.remote_ip needs.
# The standard one works with its stubbed `socket`. Must run after wasmify/rails/shim and before Rails loads.
$LOADED_FEATURES << $LOAD_PATH.resolve_feature_path("ipaddr")[1]
require File.join(RbConfig::CONFIG["rubylibdir"], "ipaddr.rb")
