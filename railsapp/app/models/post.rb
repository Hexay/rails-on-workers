class Post < ApplicationRecord
  include Expiring
  include ImageUpload

  # posts created before accounts existed have no author
  belongs_to :user, optional: true
  has_many :comments, dependent: :destroy

  validates :title, presence: true, uniqueness: true

  after_create_commit { CountWordsJob.perform_later(self) }
end
