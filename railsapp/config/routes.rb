Rails.application.routes.draw do
  get "up" => "rails/health#show", as: :rails_health_check
  root "pages#home"
  match "echo" => "pages#echo", via: %i[get post]
  resources :posts, only: %i[index show create destroy]
end
