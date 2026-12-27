export type MenuItem = {
  id: string;
  restaurant_id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  preview_video_url: string | null;
  is_vegetarian: boolean;
  protein_grams: number | null;
  is_available: boolean;
  tax_rate: number;
};

export type Restaurant = {
  id: string;
  name: string;
  description: string | null;
  cuisine_type: string[];
  rating: number | null;
  estimated_delivery_minutes: number;
  delivery_fee: number;
  minimum_order: number;
  is_pure_veg: boolean;
  image_url: string | null;
  address: string;
  latitude: number;
  longitude: number;
  menu_items: MenuItem[];
  distance_meters?: number;
};

export type CartItem = {
  item: MenuItem;
  restaurant: Pick<Restaurant, "id" | "name" | "delivery_fee">;
  quantity: number;
};

export type DietFilters = {
  under150: boolean;
  highProtein: boolean;
  pureVeg: boolean;
  within15Minutes: boolean;
};

export type GroupCartPayloadItem = {
  menu_item_id: string;
  quantity: number;
  added_by: string;
};
