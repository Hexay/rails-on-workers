# Redmine does not fit in a Worker's memory with everything loaded. What few requests need stays on disk until one does;
# the Gemfile keeps these gems from loading at boot.
module LoadOnDemand
  def self.apply(config, loader)
    languages(config)
    pdf_export(loader)
    Object.autoload(:Rouge, "rouge")
    loader.do_not_eager_load(Rails.root.join("lib/redmine/syntax_highlighting.rb"))
    Object.autoload(:RQRCode, "rqrcode")
    Object.autoload(:ChunkyPNG, "chunky_png")
    # they need connections a Worker cannot open; the Gemfile leaves out LDAP's gem
    loader.ignore(Rails.root.join("app/models/auth_source_ldap.rb"))
    loader.do_not_eager_load(Rails.root.join("lib/redmine/imap.rb"), Rails.root.join("lib/redmine/pop3.rb"))
  end

  def self.languages(config)
    I18n.backend = I18n::Backend::LazyLoadable.new(lazy_load: true)
    config.before_eager_load { |app| app.config.eager_load_namespaces.delete(I18n) }
  end

  # Controllers include the module, but only making a PDF uses the class, which is what needs the gem.
  def self.pdf_export(loader)
    loader.ignore(Rails.root.join("lib/redmine/export/pdf.rb"))
    loader.on_load("Redmine::Export::PDF") { |pdf, _| pdf.autoload(:ITCPDF, Rails.root.join("config/pdf_export.rb").to_s) }
  end
end
