# Prism's Ruby classes take megabytes. Parts of Rails require them at boot but only use them for some apps' templates,
# for tests or for developer commands, so they load when something first refers to Prism.
module LazyPrism
  STAND_IN = "/worker_runtime/lazy_prism"

  def self.install
    Object.autoload(:Prism, $LOAD_PATH.resolve_feature_path("prism")[1])
    $LOAD_PATH.unshift(STAND_IN)
    require "action_view/render_parser"
    require "rails/test_unit/test_parser"
    require "rails/source_annotation_extractor"
    # it parses the source of whatever raised an error, and a Worker does not have that source
    ErrorHighlight.define_singleton_method(:spot) { |*, **| nil } if defined?(ErrorHighlight)
  ensure
    $LOAD_PATH.delete(STAND_IN)
  end
end
