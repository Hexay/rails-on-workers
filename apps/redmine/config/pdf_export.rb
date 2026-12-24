require "/rails/lib/redmine/export/pdf"

# The fonts of some languages are megabytes each, so only FreeSans and FreeMono are shipped, see config/worker.rb.
module ShippedFonts
  def SetFont(family, *rest) = super(shipped(family), *rest)
  def set_font(family, *rest) = super(shipped(family), *rest)

  private
    def shipped(family)
      case family.to_s
      when /mono/i then "freemono"
      when /dejavu|freeserif/i then "freesans"
      else family
      end
    end
end

Redmine::Export::PDF::ITCPDF.prepend(ShippedFonts)
