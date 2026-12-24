# The fonts of some languages are megabytes each, so only FreeSans and FreeMono are shipped, see config/worker.rb.
module ShippedFonts
  def AddFont(family, *rest) = super(shipped(family), *rest)

  private
    def shipped(family)
      case family.to_s
      when /mono/i then "freemono"
      when /dejavu|freeserif/i then "freesans"
      else family
      end
    end
end

Rails.application.config.to_prepare { Redmine::Export::PDF::ITCPDF.prepend(ShippedFonts) }
