export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  (process.env.NODE_ENV === "development"
    ? "http://localhost:5000/api"
    : "")
).replace(/\/+$/, "");

export const BACKEND_URL = API_BASE_URL.replace(/\/api$/, "");