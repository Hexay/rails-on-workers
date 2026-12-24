# Redmine loads every language to list their names.
module LanguageNames
  OPTIONS = Rails.root.glob("config/locales/*.yml").map { |file|
    [file.read[/^  general_lang_name: (['"])(.+)\1/, 2] || raise("#{file} has no name"), file.basename(".yml").to_s]
  }.sort_by(&:first).freeze

  def languages_options(_options = {}) = OPTIONS.map { |name, code| [+name, +code] }
end

Rails.application.config.to_prepare { Redmine::I18n.prepend(LanguageNames) }
