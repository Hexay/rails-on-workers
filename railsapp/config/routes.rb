Rails.application.routes.draw do
  get "up" => "rails/health#show", as: :rails_health_check
  root "pages#home"
  match "echo" => "pages#echo", via: %i[get post]
  resource :session, only: %i[new create destroy]
  resource :registration, only: %i[new create destroy]
  resources :posts, only: %i[index show create destroy] do
    resources :comments, only: :create
  end
end
