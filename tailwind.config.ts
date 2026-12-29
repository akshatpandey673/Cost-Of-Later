import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#111111",
        paper: "#FFF6E5",
        cream: "#FFFDF6",
        lemon: "#FFE14D",
        bubble: "#FF8FC7",
        sky: "#7FDBFF",
        lime: "#B9F24D",
        tangerine: "#FF9B4A",
        grape: "#C7A6FF",
        coral: "#FF6B6B"
      },
      fontFamily: {
        sans: ['"Space Grotesk"', "ui-sans-serif", "system-ui", "sans-serif"],
        display: ['"Archivo Black"', '"Space Grotesk"', "ui-sans-serif", "sans-serif"],
        hand: ['"Caveat"', '"Patrick Hand"', "cursive"],
        mono: ['"Space Mono"', "ui-monospace", "monospace"]
      },
      boxShadow: {
        brutal: "6px 6px 0 0 #111111",
        "brutal-sm": "3px 3px 0 0 #111111",
        "brutal-lg": "9px 9px 0 0 #111111"
      }
    }
  },
  plugins: []
};

export default config;
