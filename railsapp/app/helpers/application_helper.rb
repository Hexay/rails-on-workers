module ApplicationHelper
  include Pagy::Frontend

  def markdown(text)
    renderer = Redcarpet::Render::HTML.new(escape_html: true, safe_links_only: true, hard_wrap: true)
    Redcarpet::Markdown.new(renderer, autolink: true, fenced_code_blocks: true, tables: true).render(text.to_s).html_safe
  end
end
