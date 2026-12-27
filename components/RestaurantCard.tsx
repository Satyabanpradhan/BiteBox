"use client";

import { useEffect, useRef } from "react";
import { Clock3, MapPin, Plus, Star } from "lucide-react";
import type { MenuItem, Restaurant } from "@/lib/types";

type Props = {
  restaurant: Restaurant;
  dishes: MenuItem[];
  onAdd: (restaurant: Restaurant, item: MenuItem) => void;
};

function DishPreview({ item }: { item: MenuItem }) {
  const video = useRef<HTMLVideoElement>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  const playPreview = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    void video.current?.play();
    timer.current = window.setTimeout(() => {
      if (video.current) {
        video.current.pause();
        video.current.currentTime = 0;
      }
    }, 5000);
  };

  return (
    <div className="dish-thumb-wrap">
      {item.preview_video_url ? (
        <video
          ref={video}
          className="dish-thumb dish-video"
          src={item.preview_video_url}
          poster={item.image_url ?? undefined}
          muted
          playsInline
          preload="none"
          aria-label={`${item.name} food preview`}
          onMouseEnter={playPreview}
          onMouseLeave={() => {
            if (video.current) {
              video.current.pause();
              video.current.currentTime = 0;
            }
          }}
          onTouchStart={playPreview}
          onEnded={() => {
            if (video.current) video.current.currentTime = 0;
          }}
        />
      ) : (
        <img className="dish-thumb" src={item.image_url ?? "/food-placeholder.svg"} alt={item.name} loading="lazy" />
      )}
    </div>
  );
}

export function RestaurantCard({ restaurant, dishes, onAdd }: Props) {
  return (
    <article className="restaurant-card">
      <img
        className="restaurant-cover"
        src={restaurant.image_url ?? "/food-placeholder.svg"}
        alt={`${restaurant.name} restaurant`}
        loading="lazy"
      />
      <div className="restaurant-content">
        <div className="restaurant-heading">
          <h3>{restaurant.name}</h3>
          {restaurant.rating !== null && <span className="rating-pill"><Star size={13} fill="currentColor" /> {restaurant.rating.toFixed(1)}</span>}
        </div>
        <p className="restaurant-meta">
          {restaurant.cuisine_type.join(" · ")}<br />
          <Clock3 size={13} /> {restaurant.estimated_delivery_minutes} min
          {restaurant.distance_meters !== undefined && <> · <MapPin size={13} /> {(restaurant.distance_meters / 1000).toFixed(1)} km away</>}
          {" · "}₹{restaurant.delivery_fee} delivery
        </p>
        {dishes.length ? (
          <div className="dish-list">
            {dishes.map((item) => (
              <div className="dish-row" key={item.id}>
                <DishPreview item={item} />
                <div>
                  <div className="dish-name">{item.name}</div>
                  <div className="dish-info">
                    ₹{item.price}{item.protein_grams !== null ? ` · ${item.protein_grams}g protein` : ""}
                    {item.is_vegetarian ? " · Veg" : ""}
                  </div>
                </div>
                <button className="add-button" onClick={() => onAdd(restaurant, item)} aria-label={`Add ${item.name} to cart`}>
                  <Plus size={15} /> Add
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="restaurant-meta">No dishes match these filters right now.</p>
        )}
      </div>
    </article>
  );
}
