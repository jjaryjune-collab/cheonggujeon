import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // 정적 스냅샷 JSON 과 가상 샘플만 사용한다. 서버 런타임에 외부 API 키가 필요 없다.
  env: {},
};

export default nextConfig;
