# The demo is open to anyone and nobody moderates it, so what visitors leave is deleted after a day.
module Expiring
  extend ActiveSupport::Concern

  LIFETIME = 24.hours

  included do
    scope :expired, -> { where(created_at: ..LIFETIME.ago) }
    after_create_commit { RemoveExpiredJob.set(wait: LIFETIME).perform_later }
  end
end
