import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";

// Tailwind's space and divide rules make Chromium restyle entire sibling
// subtrees when a grocery moves. Count the same non-hidden children instead.
const spacing = {
  postcssPlugin: "child-spacing",
  Rule(rule) {
    rule.selector = rule.selector.replace(
      "> :not([hidden]) ~ :not([hidden])",
      "> :nth-child(n + 2 of :not([hidden]))",
    );
  },
};

export default {
  plugins: [tailwindcss(), spacing, autoprefixer()],
};
