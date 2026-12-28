// The website of the guides. prepare.py writes the pages and the menu from README.md, docs/ and the skill.
import {readFileSync} from "node:fs";
import starlight from "@astrojs/starlight";
import {defineConfig} from "astro/config";

const {site, base, languages, menu, repository} = JSON.parse(readFileSync(new URL("./src/data/site.json", import.meta.url)));

export default defineConfig({
  site,
  base,
  trailingSlash: "always",
  integrations: [starlight({
    title: "ACE Music V1 Flash",
    logo: {src: "./src/assets/mark.jpg", alt: ""},
    favicon: "/mark.png",
    defaultLocale: "root",
    locales: languages,
    sidebar: menu,
    social: [
      {icon: "github", label: "GitHub", href: repository},
      {icon: "discord", label: "Discord", href: "https://discord.gg/PeWDxrkdj7"},
    ],
    tableOfContents: {minHeadingLevel: 2, maxHeadingLevel: 3},
    customCss: ["@fontsource-variable/archivo/wdth.css", "./src/styles/site.css"],
    components: {Hero: "./src/components/Home.astro", SocialIcons: "./src/components/HeaderLinks.astro"},
    credits: false,
  })],
});
