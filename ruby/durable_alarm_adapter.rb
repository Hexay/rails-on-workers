require "active_job"
require "durable_sqlite"

module ActiveJob
  module QueueAdapters
    # Stores jobs in the Durable Object's database and runs them from its alarm. See docs/jobs.md
    class DurableAlarmAdapter < AbstractAdapter
      def enqueue(job) = enqueue_at(job, Time.now.to_f)

      # The row is written inside the caller's transaction, so a rolled back request enqueues nothing.
      def enqueue_at(job, timestamp)
        # Rails only opens a transaction at its first query, and this write is not one
        ActiveRecord::Base.lease_connection.materialize_transactions
        payload = JSON.generate(run_at: (timestamp * 1000).ceil, job: job.serialize)
        job.provider_job_id = DurableSqlite::Host.call("enqueue", payload)
      end
    end
  end
end
