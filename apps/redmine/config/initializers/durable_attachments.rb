# Redmine reads and writes attachments as files on a disk. Here they are rows of the database, and the file is a copy in
# memory for as long as the request or job lasts.
module DurableAttachments
  FILES = DurableSqlite::Files

  def diskfile
    path = super
    if disk_filename.present? && !File.exist?(path) && FILES.exist?(durable_key)
      FileUtils.mkdir_p(File.dirname(path))
      FILES.copy_to(path, durable_key)
    end
    path
  end

  private
    def durable_key = "attachments/#{disk_directory}/#{disk_filename}"

    def files_to_final_location
      uploaded = @temp_file
      super
      FILES.write(durable_key, diskfile) if uploaded
    end

    def delete_from_disk!
      super
      FILES.delete(durable_key) if disk_filename.present?
    end

    # it saves space by comparing files on the disk
    def reuse_existing_file_if_possible = nil
end

Rails.application.config.to_prepare { Attachment.prepend(DurableAttachments) }
# not whatever Attachment.storage_path is by then: only this directory is known to hold nothing but copies
copies = Redmine::Configuration["attachments_storage_path"]
Rails.application.executor.to_complete { FileUtils.rm_rf(copies) }
