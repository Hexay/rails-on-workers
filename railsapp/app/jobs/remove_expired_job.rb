# Goes by age instead of taking a record, as a post can outlive the account it was written with.
class RemoveExpiredJob < ApplicationJob
  BATCH = 50 # requests wait while a job runs

  def perform
    posts = Post.expired.or(Post.where(user: User.expired)).limit(BATCH).to_a
    posts.each(&:destroy!)
    return self.class.perform_later if posts.size == BATCH

    users = User.expired.limit(BATCH).to_a
    users.each(&:destroy!)
    self.class.perform_later if users.size == BATCH
  end
end
