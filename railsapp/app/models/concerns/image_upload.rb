# One small image per record, stored in the app's database. The limits keep a public site inside the free storage.
# The record must belong to a `user` that has many of it.
module ImageUpload
  extend ActiveSupport::Concern

  TYPES = %w[image/png image/jpeg image/gif image/webp].freeze
  MAX_BYTES = 2.megabytes
  MAX_BYTES_PER_USER = 20.megabytes
  MAX_BYTES_IN_TOTAL = 500.megabytes

  included do
    has_one_attached :image
    validate :image_is_acceptable, if: -> { attachment_changes["image"].is_a?(ActiveStorage::Attached::Changes::CreateOne) }
  end

  class_methods do
    def image_bytes_of(user)
      ActiveStorage::Attachment.joins(:blob).where(record_type: name, record_id: where(user: user).select(:id)).sum(:byte_size)
    end
  end

  private
    def image_is_acceptable
      upload = attachment_changes["image"]
      size = upload.blob.byte_size
      # the blob's own type trusts the file name when the content is unknown
      errors.add(:image, "must be a PNG, JPEG, GIF or WebP file") unless TYPES.include?(Marcel::MimeType.for(upload.attachable.open))
      if size > MAX_BYTES
        errors.add(:image, "must be at most #{MAX_BYTES.to_fs(:human_size)}")
      elsif self.class.image_bytes_of(user) + size > MAX_BYTES_PER_USER
        errors.add(:image, "would take you over your #{MAX_BYTES_PER_USER.to_fs(:human_size)} of images; delete a post first")
      elsif ActiveStorage::Blob.sum(:byte_size) + size > MAX_BYTES_IN_TOTAL
        errors.add(:image, "can't be stored: this site is full")
      end
    end
end
