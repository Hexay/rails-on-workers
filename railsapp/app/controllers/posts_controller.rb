class PostsController < ApplicationController
  allow_unauthenticated_access only: %i[index show]
  before_action :resume_session, only: %i[index show]

  def index
    @post = Post.new
    load_posts
  end

  def show
    @post = Post.includes(comments: :user).find(params[:id])
  end

  def create
    @post = Current.user.posts.new(post_params)
    if @post.save
      redirect_to posts_path, notice: "Post created."
    else
      load_posts
      render :index, status: :unprocessable_entity
    end
  end

  def destroy
    Current.user.posts.find(params[:id]).destroy!
    redirect_to posts_path, notice: "Post deleted.", status: :see_other
  end

  private
    # A string would be taken as the signed id of a stored file, which anyone can read from an image's URL.
    def post_params
      params.expect(post: %i[title body image]).tap do |fields|
        fields.delete(:image) unless fields[:image].is_a?(ActionDispatch::Http::UploadedFile)
      end
    end

    def load_posts
      @pagy, @posts = pagy(Post.includes(:user).order(created_at: :desc, id: :desc), limit: 10)
    end
end
