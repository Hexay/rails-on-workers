class Comment < ApplicationRecord
  belongs_to :post, counter_cache: true
  belongs_to :user

  validates :body, presence: true, length: { maximum: 2000 }

  after_create_commit :broadcast_to_readers

  private
    def broadcast_to_readers
      broadcast_append_to post, target: "comments"
      count = ActionController::Base.helpers.pluralize(post.reload.comments_count, "comment")
      broadcast_update_to post, target: "comments_count", html: count
    end
end
