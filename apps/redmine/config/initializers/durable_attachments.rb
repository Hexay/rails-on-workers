# Redmine reads and writes attachments as files on a disk. Here they are rows of the database, and the file is a copy in
# memory for as long as the request or job lasts.
module DurableAttachments
  FILES = DurableSqlite::Files

  def diskfile
    path = super
    if disk_filename.present? && !File.exist?(path) && (data = FILES.read(durable_key))
      FileUtils.mkdir_p(File.dirname(path))
      File.binwrite(path, data)
    end
    path
  end

  private
    def durable_key = "attachments/#{disk_directory}/#{disk_filename}"

    def files_to_final_location
      uploaded = @temp_file
      super
      FILES.write(durable_key, File.binread(diskfile)) if uploaded
    end

    def delete_from_disk!
      super
      FILES.delete(durable_key) if disk_filename.present?
    end

    # it saves space by comparing files on the disk
    def reuse_existing_file_if_possible = nil
end

Rails.application.config.to_prepare { Attachment.prepend(DurableAttachments) }
Rails.application.executor.to_complete { FileUtils.rm_rf(Attachment.storage_path) }
