class CommentsController < ApplicationController
  def create
    post = Post.find(params[:post_id])
    comment = post.comments.new(params.expect(comment: [:body]).merge(user: Current.user))
    if comment.save
      redirect_to post, notice: "Comment added."
    else
      redirect_to post, alert: comment.errors.full_messages.to_sentence
    end
  end
end
