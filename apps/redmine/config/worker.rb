SnapshotWarmup.paths = %w[/ /login /account/register /projects /issues /activity /search?q=a /news /projects.json]

fonts = Dir["/bundle/gems/rbpdf-font-*/lib/fonts/free{sans,mono}*.z"] # the rest: see config/initializers/pdf_fonts.rb
translations = I18n.load_path.map { |path| File.expand_path(path) }.grep(%r{\A/bundle/.*\.yml\z})
SnapshotWarmup.gem_files = fonts + translations
