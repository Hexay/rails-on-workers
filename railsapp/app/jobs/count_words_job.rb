class CountWordsJob < ApplicationJob
  def perform(post)
    post.update!(word_count: post.body.to_s.split.size)
  end
end
