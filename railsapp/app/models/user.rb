class User < ApplicationRecord
  include Expiring

  # before the posts lose their author, below; their text stays
  before_destroy { posts.with_attached_image.each { |post| post.image.purge_later } }

  has_secure_password
  has_many :sessions, dependent: :destroy
  has_many :posts, dependent: :nullify
  has_many :comments, dependent: :destroy

  normalizes :email_address, with: ->(e) { e.strip.downcase }
  validates :email_address, presence: true, uniqueness: true, format: { with: URI::MailTo::EMAIL_REGEXP }
  validates :password, length: { minimum: 8 }, allow_nil: true

  def display_name = email_address.split("@").first
end
