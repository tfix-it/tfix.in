/** T FIX® brand colours for the Tailwind builds of tfix.in and repair.tfix.in
    (print.tfix.in uses the same values in print/assets/tokens.css). */
module.exports = {
  theme: {
    extend: {
      colors: {
        gold: { DEFAULT: "#D8B04E", light: "#F0D58A", deep: "#A8822A" },
        tblue: { DEFAULT: "#4D8DFF", soft: "#9CC0FF", deep: "#2F67D8" },
        ink: { 950: "#050609", 900: "#08090C", 800: "#101218", 700: "#161A22", 600: "#1D222C" }
      }
    }
  }
};
