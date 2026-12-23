=== Cortext ===
Contributors: priethor, mcsf
Tags: knowledge-base, collections, custom-post-types, block-editor, publishing
Requires at least: 7.2
Tested up to: 7.2
Requires PHP: 8.1
Stable tag: 0.8.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Build a WordPress-native knowledge base with pages, typed collections, views, and public publishing.

== Description ==

Cortext is a beta knowledge base workspace for WordPress. It gives you documents, typed collections, multiple views, relation fields, rollups, and public pages without moving your data out of WordPress.

**Important:** Cortext is still in beta. We recommend trying it somewhere low-stakes first. Some workflows may change during the beta.

= What you can try =

* Write nested documents in the WordPress block editor, with callouts, bookmarks and to-do lists.
* Create collections with typed properties (text, numbers, dates, statuses, people, places, files, formulas and more), and see them as a table, grid, list or board.
* Link documents with relations and rollups, and mention them, or people, with @.
* Give one document several traits, so it shows up in several collections without copies.
* Embed collection views in documents.
* Import your pages and databases from Notion, through its API or from an export file.
* Make it yours: pick a look, light or dark, a palette (or make your own) and the style you write in.
* Publish documents in Cortext's look or with your active WordPress theme.

Behind the scenes, Cortext stores documents, collection definitions, fields, and collection rows as WordPress posts and post meta. You can still inspect the raw data with normal WordPress tools.

== Installation ==

Install Cortext from the WordPress plugin directory:

1. In wp-admin, go to Plugins, then Add New.
2. Search for "Cortext".
3. Install and activate Cortext, then open "Cortext" from the admin menu.
4. Try the workspace with sample content first.

It is beta software, so install it somewhere you can experiment first.

Developers who want sample data can run `wp cortext seed` with WP-CLI.

== Frequently Asked Questions ==

= Is Cortext production ready? =

Not yet. Cortext is ready to try, but still early. Use it somewhere low-stakes before relying on it for important content.

= Does Cortext connect to external services? =

Only for a few features. Everything else stays inside WordPress with no external calls. The exceptions are the optional Notion import, looking up a place on OpenStreetMap, reading the title and details of a web page when you add a link to it, showing bookmarks, embeds and mentions of other sites, and anonymous usage statistics, which stay off unless an administrator turns them on; the External services section below covers what each sends and when.

= Where is the source for the built JavaScript and CSS? =

Source code and build tooling live at https://github.com/Automattic/cortext. The JavaScript and CSS shipped in the plugin package are built from that repository.

= What happens to my content if I deactivate Cortext? =

Your content stays in WordPress as posts and post meta. Deactivating Cortext, or deleting the plugin, does not remove it, and you can still see and export it with the normal WordPress tools.

= Which fonts does Cortext bundle? =

Cortext's interface and document styles use Inter and Inter Tight (by Rasmus Andersson), Newsreader, Virgil (by Ellinor Rapp), mononoki (by Matthias Tellen) and Manrope (by Mikhail Sharanda), bundled in `assets/fonts/` so nothing loads from a font service. All six are under the SIL Open Font License 1.1; the license texts sit next to the files.

= How do I report a bug or send feedback? =

Cortext is in beta and feedback helps. Open an issue at https://github.com/Automattic/cortext/issues. For a security problem, follow the security policy in that repository instead.

== External services ==

Cortext runs inside your WordPress install. It reaches three external services, each only when you ask: the optional Notion import, OpenStreetMap's place search, and anonymous usage statistics. It also reads a web page when you add a link to it, and shows bookmarks, embeds and mentions of other sites.

The import reads content from a Notion workspace into Cortext. It runs only when you connect Notion with an integration token and start an import, or upload a Notion export file; nothing leaves your site otherwise. The token is saved on your site for the user who added it, and deleted when they disconnect. When you connect or run an import, Cortext sends that token and the IDs of the collections you picked to the Notion API at api.notion.com, which returns the content to store in WordPress. To match the people in that content to users of your site, the import also reads their email addresses when the integration can see them; people with no account here are kept by name, with their email when Notion shares it. Files and images in the imported content are copied into your media library from wherever Notion keeps them, and icons from Notion's own set are downloaded from Notion. An export file is read on your site; importing one reaches out only for those icons and for files the export links to instead of holding.

Notion's Terms of Service (https://www.notion.so/28ffdd083dc3473e9c2da6ec011b58ac) and Privacy Policy (https://www.notion.com/trust/privacy-policy) cover that traffic.

Place search finds where a place is for a Place property. It runs only when you type a place in a Place property and press Enter. Your browser then sends the text you typed and your site's language to OpenStreetMap's Nominatim service at nominatim.openstreetmap.org, which returns matching places. Like any request from a browser, it also shows Nominatim your IP address and your site's address. The name and coordinates of the one you pick are saved on your site. Links on places open openstreetmap.org.

OpenStreetMap's Nominatim usage policy (https://operations.osmfoundation.org/policies/nominatim/) and the OpenStreetMap Foundation's Privacy Policy (https://osmfoundation.org/wiki/Privacy_Policy) cover that traffic.

Link titles come from the web pages that URL properties link to. When you add or change a link in a URL property, or press "Title" while editing one, your site requests that page, as it does when you paste a link in the WordPress editor, and saves its title. The request shows the page's site your server's IP address and your site's address. Looking at a document or a collection never causes that request, in the app or on published pages. Where a title shows, in the app and on published pages, the browser loads the linked site's icon from that site, which shows it the reader's IP address but not the page they're on. Turn off "Show link titles" in a property's settings to stop both for its links.

Bookmarks, embeds and links shown as mentions also load from the linked site, in the app and on published pages: a bookmark its icon and image, an embed its content, a mention its icon, which shows that site the reader's IP address. When you paste a link in a document, or add a bookmark or an embed, your site requests the linked page, or the service that embeds it, to read its details, which shows that site your server's IP address and your site's address.

Usage statistics show which parts of Cortext get used. They are off until a site administrator turns them on, from the welcome step of the tour or from Settings, Usage statistics. Once they are on, opening Cortext (once a day), using a feature such as a board view or a template (once a day per feature), finishing a tour step and finishing an import each add 1 to a plain total in WordPress.com's stats service at pixel.wp.com. Each count says only what it counts: the Cortext version, the feature, the tour step, or the import source and whether it worked; the daily counts also say whether they come from the plugin or the desktop app, and once a week, roughly how many documents there are. It carries no ID and none of your content, titles or names. Like any request, it shows the service an IP address: your browser sends the daily count, and your site sends the rest. Defining `CORTEXT_USAGE_SHARING` as `false` in wp-config.php keeps them off and hides the setting. The full list is at https://github.com/Automattic/cortext/blob/main/docs/using-cortext.md#usage-statistics.

WordPress.com's Terms of Service (https://wordpress.com/tos/) and Automattic's Privacy Policy (https://automattic.com/privacy/) cover that traffic.

== Screenshots ==

1. A collection of books, with relations to their authors and publishers.

== Changelog ==

= 0.8.0 =
Enhancements:

**Canvas**

* Add pages with /page in the peek. ([#929](https://github.com/Automattic/cortext/pull/929))

**Collections**

* Insert a hidden property beside a column from its menu. ([#904](https://github.com/Automattic/cortext/pull/904))
* Give every column the same menu, with Add filter. ([#909](https://github.com/Automattic/cortext/pull/909))
* Pick how a table, grid or list groups its rows. ([#915](https://github.com/Automattic/cortext/pull/915))
* Group Move and Insert so a column's menu fits on a laptop screen. ([#922](https://github.com/Automattic/cortext/pull/922))
* Rename a view in place of its tab, like a column or a document. ([#924](https://github.com/Automattic/cortext/pull/924))
* Light up only the property name or value under the pointer. ([#932](https://github.com/Automattic/cortext/pull/932))

**Shell**

* Preview tables and row properties. ([#868](https://github.com/Automattic/cortext/pull/868))
* Wrap UI text without leaving a word alone on its last line. ([#883](https://github.com/Automattic/cortext/pull/883))
* Show the document's icon in the inspector without a frame. ([#894](https://github.com/Automattic/cortext/pull/894))

**Publishing**

* Show a document's properties on its public page. ([#878](https://github.com/Automattic/cortext/pull/878))

**Other**

* Add anonymous usage counters, off by default in the plugin. ([#843](https://github.com/Automattic/cortext/pull/843))
* Keep the New menus to three templates. ([#845](https://github.com/Automattic/cortext/pull/845))
* Bring in every view of a Notion database. ([#847](https://github.com/Automattic/cortext/pull/847))
* Theme the whole app in light or dark, and keep the choice with the account. ([#850](https://github.com/Automattic/cortext/pull/850))
* Let the site show published documents in the Cortext theme. ([#851](https://github.com/Automattic/cortext/pull/851))
* Pick a look, with palettes, an interface style and a document style. ([#852](https://github.com/Automattic/cortext/pull/852))
* Pick each mode's palette and an accent, and give each collection a color. ([#853](https://github.com/Automattic/cortext/pull/853))
* Rebuild Appearance like Global Styles, with palettes of your own. ([#854](https://github.com/Automattic/cortext/pull/854))
* Carry the looks through every control, color and font of the app. ([#855](https://github.com/Automattic/cortext/pull/855))
* Publish documents in the Cortext look by default. ([#856](https://github.com/Automattic/cortext/pull/856))
* Print only the theme CSS published documents use. ([#861](https://github.com/Automattic/cortext/pull/861))
* Give the block toolbar the interface style's outline and shadow. ([#862](https://github.com/Automattic/cortext/pull/862))
* Pick a look and a mode in the tour. ([#863](https://github.com/Automattic/cortext/pull/863))
* Count which features get used, the workspace size and a return in the second month. ([#865](https://github.com/Automattic/cortext/pull/865))
* Outline popovers and modals in a lighter gray in dark mode. ([#871](https://github.com/Automattic/cortext/pull/871))
* Show whose view the preview is and pick the published look on a Readers tab. ([#873](https://github.com/Automattic/cortext/pull/873))
* Keep the app still while it loads. ([#874](https://github.com/Automattic/cortext/pull/874))
* Give WordPress's newer menus the look's outline, shadow and corners. ([#875](https://github.com/Automattic/cortext/pull/875))
* Preload the next result's tables and properties. ([#876](https://github.com/Automattic/cortext/pull/876))
* Give every menu the same sizes and highlight, and icons on actions and filters. ([#879](https://github.com/Automattic/cortext/pull/879))
* Ask for a result's tables before its content loads. ([#880](https://github.com/Automattic/cortext/pull/880))
* Add amber and white phosphors to Console. ([#886](https://github.com/Automattic/cortext/pull/886))
* Paint Cortext light's main buttons in its accent. ([#887](https://github.com/Automattic/cortext/pull/887))
* Size a document's properties like its table, per document style. ([#888](https://github.com/Automattic/cortext/pull/888))
* Set Gazette documents like a newspaper. ([#889](https://github.com/Automattic/cortext/pull/889))
* Give the controls in view and filter panels the look's fields. ([#890](https://github.com/Automattic/cortext/pull/890))
* Write WordPress's components in the palette's ink. ([#891](https://github.com/Automattic/cortext/pull/891))
* Use the accent in Doodle and Margin as Cortext does. ([#896](https://github.com/Automattic/cortext/pull/896))
* Quiet relation chips down to the rest of the row. ([#903](https://github.com/Automattic/cortext/pull/903))
* Keep formulas that read when a page was created or edited. ([#911](https://github.com/Automattic/cortext/pull/911))
* Add pages inside a row with /page. ([#912](https://github.com/Automattic/cortext/pull/912))
* Bring in the pages and databases inside a row. ([#913](https://github.com/Automattic/cortext/pull/913))
* Group dates by day, week, month or year, and numbers by range. ([#914](https://github.com/Automattic/cortext/pull/914))
* Set up a first visit and offer three ways to start. ([#935](https://github.com/Automattic/cortext/pull/935))
* Open the loading screen in the app's own look. ([#936](https://github.com/Automattic/cortext/pull/936))
* Give hover, selection and focus one look across the app. ([#940](https://github.com/Automattic/cortext/pull/940))
* Write links and selected text in the accent where they read. ([#942](https://github.com/Automattic/cortext/pull/942))
* Make the collection's New a primary button and let templates be reordered. ([#943](https://github.com/Automattic/cortext/pull/943))
* Give Console light the Amber and Black flavors Console dark has. ([#947](https://github.com/Automattic/cortext/pull/947))
* Let readers pick a look and light or dark for themselves. ([#948](https://github.com/Automattic/cortext/pull/948))
* Link rows and related documents to their pages. ([#949](https://github.com/Automattic/cortext/pull/949))
* Open rows beside the page, as in the app's peek. ([#950](https://github.com/Automattic/cortext/pull/950))
* Open a collection's templates over the row, with a way back to the list. ([#957](https://github.com/Automattic/cortext/pull/957))
* Show how each template starts in the templates list. ([#961](https://github.com/Automattic/cortext/pull/961))

Bug fixes:

**Collections**

* Show new formula values on a full-page document after editing a property. ([#846](https://github.com/Automattic/cortext/pull/846))
* Fade cell values out under the edit pencil. ([#859](https://github.com/Automattic/cortext/pull/859))
* Keep a new document's creation date while it's a draft. ([#885](https://github.com/Automattic/cortext/pull/885))
* Move the property menu off a component WordPress 7.3 removes. ([#898](https://github.com/Automattic/cortext/pull/898))
* Keep the add-property button inside the table. ([#902](https://github.com/Automattic/cortext/pull/902))
* Ring a row's Open button only for the keyboard. ([#905](https://github.com/Automattic/cortext/pull/905))
* Keep the search next to the view controls. ([#930](https://github.com/Automattic/cortext/pull/930))
* Edit a table cell's text in place, with one focus ring. ([#933](https://github.com/Automattic/cortext/pull/933))
* Show the row drag handle and close the gap at the table's left edge. ([#953](https://github.com/Automattic/cortext/pull/953))
* Drop a dragged row in one move, without the jolt at the end. ([#956](https://github.com/Automattic/cortext/pull/956))
* Keep the title in a dragged row's preview when the table is narrow. ([#960](https://github.com/Automattic/cortext/pull/960))

**Shell**

* Show document titles with quotes and × as text. ([#867](https://github.com/Automattic/cortext/pull/867))
* Stop Home from saying the workspace is empty while it loads. ([#908](https://github.com/Automattic/cortext/pull/908))

**Publishing**

* Keep the Publish button steady through autosaves. ([#836](https://github.com/Automattic/cortext/pull/836))
* Let the cover reach the window's edges. ([#921](https://github.com/Automattic/cortext/pull/921))
* Show a relation's first chips and a count that opens the rest. ([#954](https://github.com/Automattic/cortext/pull/954))

**Other**

* Let the site's theme style the blocks of published documents. ([#842](https://github.com/Automattic/cortext/pull/842))
* Keep link preview images from being cropped. ([#844](https://github.com/Automattic/cortext/pull/844))
* Keep groupings by number, and say which grouping didn't come in. ([#848](https://github.com/Automattic/cortext/pull/848))
* Start everyone on the Cortext look, apart from what the site picks for readers. ([#860](https://github.com/Automattic/cortext/pull/860))
* Go back to Settings when Appearance was opened there. ([#864](https://github.com/Automattic/cortext/pull/864))
* Keep the cover's buttons readable on light covers. ([#877](https://github.com/Automattic/cortext/pull/877))
* Give every checkbox the interface's shape and the palette's ink. ([#884](https://github.com/Automattic/cortext/pull/884))
* Mark the current item in WordPress dark with a neutral gray. ([#892](https://github.com/Automattic/cortext/pull/892))
* Draw a row's Open button like the interface's other buttons. ([#893](https://github.com/Automattic/cortext/pull/893))
* Stop a property's name and value from drawing their own hover boxes. ([#895](https://github.com/Automattic/cortext/pull/895))
* Follow the palette in the media library. ([#897](https://github.com/Automattic/cortext/pull/897))
* Keep the versions of the option in use inside its card in Appearance. ([#899](https://github.com/Automattic/cortext/pull/899))
* Show a collection's data in the palette's text color. ([#900](https://github.com/Automattic/cortext/pull/900))
* Keep the command palette's category readable on the current item. ([#901](https://github.com/Automattic/cortext/pull/901))
* Stop the canvas from flashing lighter as a document loads in dark mode. ([#907](https://github.com/Automattic/cortext/pull/907))
* Make grids, lists and boards follow the look as tables do. ([#923](https://github.com/Automattic/cortext/pull/923))
* Mark the current page as current, not pressed, in the sidebar and Settings. ([#934](https://github.com/Automattic/cortext/pull/934))
* Draw to-do checks, template blanks and shadows in the palette's colors. ([#937](https://github.com/Automattic/cortext/pull/937))
* Keep gray text and field outlines readable in every palette. ([#938](https://github.com/Automattic/cortext/pull/938))
* Draw option groups as the interface draws its fields and toggles. ([#944](https://github.com/Automattic/cortext/pull/944))
* Fit the palette list in Appearance to the interface's row height. ([#946](https://github.com/Automattic/cortext/pull/946))
* Match the editor's title spacing, icon, properties and collection views. ([#952](https://github.com/Automattic/cortext/pull/952))
* Show focus rings whole in the sidebar and column headers. ([#955](https://github.com/Automattic/cortext/pull/955))
* Keep a page's collection view after visiting another collection. ([#974](https://github.com/Automattic/cortext/pull/974))

= 0.7.0 =
Enhancements:

**Canvas**

* Add templates for documents and collection rows. ([#392](https://github.com/Automattic/cortext/pull/392))
* Create a subpage from inside a page with /page. ([#759](https://github.com/Automattic/cortext/pull/759))
* Mention a document by pasting its link. ([#825](https://github.com/Automattic/cortext/pull/825))
* Offer Embed only for links WordPress can embed. ([#828](https://github.com/Automattic/cortext/pull/828))

**Collections**

* Sort Relations by the title of their first chip. ([#757](https://github.com/Automattic/cortext/pull/757))
* Add named views to collections. ([#800](https://github.com/Automattic/cortext/pull/800))
* Keep the open view per person instead of saving it. ([#819](https://github.com/Automattic/cortext/pull/819))
* Turn collection views into tabs. ([#820](https://github.com/Automattic/cortext/pull/820))

**Shell**

* Keep the peek in the address. ([#812](https://github.com/Automattic/cortext/pull/812))

**Performance**

* Check the property index without queries and stop failed rebuilds from looping. ([#792](https://github.com/Automattic/cortext/pull/792))

**Other**

* Fill a row's blocks with its properties. ([#599](https://github.com/Automattic/cortext/pull/599))
* Show a row's properties inside its text. ([#607](https://github.com/Automattic/cortext/pull/607))
* Show property references like the properties panel. ([#615](https://github.com/Automattic/cortext/pull/615))
* Duplicate and delete templates. ([#646](https://github.com/Automattic/cortext/pull/646))
* Manage templates from a list. ([#648](https://github.com/Automattic/cortext/pull/648))
* Start New from a default template. ([#653](https://github.com/Automattic/cortext/pull/653))
* Take templates out of experiments. ([#655](https://github.com/Automattic/cortext/pull/655))
* Point to templates from the tour and the Traits view. ([#661](https://github.com/Automattic/cortext/pull/661))
* Add more formula functions and operators. ([#758](https://github.com/Automattic/cortext/pull/758))
* Load a published collection one page at a time. ([#761](https://github.com/Automattic/cortext/pull/761))
* Read multi-select and files properties as lists in formulas. ([#780](https://github.com/Automattic/cortext/pull/780))
* Read linked documents in formulas. ([#781](https://github.com/Automattic/cortext/pull/781))
* Stop the editor header guards from re-running on every keystroke. ([#787](https://github.com/Automattic/cortext/pull/787))
* Page the document list in the database. ([#789](https://github.com/Automattic/cortext/pull/789))
* Update the property index in one batch after relation changes. ([#790](https://github.com/Automattic/cortext/pull/790))
* Refer to a row's properties from its templates. ([#803](https://github.com/Automattic/cortext/pull/803))
* Open templates full screen, with block settings. ([#807](https://github.com/Automattic/cortext/pull/807))
* Connect template blocks to their collection's properties. ([#813](https://github.com/Automattic/cortext/pull/813))
* Open a collection's templates in the peek. ([#822](https://github.com/Automattic/cortext/pull/822))
* Show every view of a published collection as tabs. ([#824](https://github.com/Automattic/cortext/pull/824))
* Show pasted links as mentions with the page title. ([#826](https://github.com/Automattic/cortext/pull/826))
* Count checked boxes in rollups. ([#831](https://github.com/Automattic/cortext/pull/831))
* Import rollups Cortext can't calculate as their values. ([#832](https://github.com/Automattic/cortext/pull/832))
* Let formulas read rollups that give one value. ([#833](https://github.com/Automattic/cortext/pull/833))
* Let rollups read the related documents' titles. ([#839](https://github.com/Automattic/cortext/pull/839))

Bug fixes:

**Canvas**

* Keep typing after a mention at the end of a paragraph. ([#811](https://github.com/Automattic/cortext/pull/811))

**Collections**

* Keep quick picks and show save errors in cell editors. ([#784](https://github.com/Automattic/cortext/pull/784))
* Keep collection views readable when a page, calculation or refresh goes wrong. ([#788](https://github.com/Automattic/cortext/pull/788))
* Leave out formulas that read a relation when duplicating a collection. ([#799](https://github.com/Automattic/cortext/pull/799))

**Shell**

* Ask to restore the collection or parent first when it's still in Trash. ([#798](https://github.com/Automattic/cortext/pull/798))
* Show current property values in the command palette preview. ([#805](https://github.com/Automattic/cortext/pull/805))

**Desktop**

* Stop the desktop app's loading page from failing at launch. ([#772](https://github.com/Automattic/cortext/pull/772))

**Other**

* Ignore the Enter that accepts an IME conversion in inline editors. ([#783](https://github.com/Automattic/cortext/pull/783))
* Use the glossary's words across the interface. ([#785](https://github.com/Automattic/cortext/pull/785))
* Make document actions work the same everywhere. ([#786](https://github.com/Automattic/cortext/pull/786))
* Keep every open document locked while a row is open in a peek. ([#793](https://github.com/Automattic/cortext/pull/793))
* Keep relations whose Notion property id has a backslash. ([#834](https://github.com/Automattic/cortext/pull/834))

= 0.6.0 =
Enhancements:

**Canvas**

* Show links that can't be embedded as bookmark cards. ([#576](https://github.com/Automattic/cortext/pull/576))
* Add a callout block. ([#597](https://github.com/Automattic/cortext/pull/597))
* Add a to-do list block. ([#664](https://github.com/Automattic/cortext/pull/664))
* Give each callout preset its own icon. ([#686](https://github.com/Automattic/cortext/pull/686))

**Collections**

* Add a Files & media property. ([#578](https://github.com/Automattic/cortext/pull/578))
* Use a Files & media property as the grid card preview. ([#579](https://github.com/Automattic/cortext/pull/579))
* Add an ID property that numbers documents. ([#601](https://github.com/Automattic/cortext/pull/601))
* Add a Status property with fixed workflow groups. ([#681](https://github.com/Automattic/cortext/pull/681))
* Let each Status option pick an icon from its group. ([#682](https://github.com/Automattic/cortext/pull/682))
* Turn a select into a Status, and back. ([#689](https://github.com/Automattic/cortext/pull/689))
* Look places up on OpenStreetMap. ([#694](https://github.com/Automattic/cortext/pull/694))
* Filter a Status by its group. ([#712](https://github.com/Automattic/cortext/pull/712))
* Add a Person property. ([#713](https://github.com/Automattic/cortext/pull/713))
* Add a board layout to collection views. ([#718](https://github.com/Automattic/cortext/pull/718))
* Move board cards between columns. ([#719](https://github.com/Automattic/cortext/pull/719))
* Reorder board cards within a column. ([#720](https://github.com/Automattic/cortext/pull/720))
* Create documents from a board column. ([#721](https://github.com/Automattic/cortext/pull/721))
* Show boards on published pages. ([#722](https://github.com/Automattic/cortext/pull/722))
* Tell agents which collections a collection is a kind of. ([#738](https://github.com/Automattic/cortext/pull/738))
* Add Jane Austen and her novels to the sample library. ([#743](https://github.com/Automattic/cortext/pull/743))

**Other**

* Mention people with @. ([#598](https://github.com/Automattic/cortext/pull/598))
* Add a phone number property. ([#602](https://github.com/Automattic/cortext/pull/602))
* Import the content of Notion rows. ([#609](https://github.com/Automattic/cortext/pull/609))
* Keep the Notion connection on the server. ([#610](https://github.com/Automattic/cortext/pull/610))
* Import tables, columns, media and page links from Notion. ([#611](https://github.com/Automattic/cortext/pull/611))
* Pick an end date for date properties. ([#627](https://github.com/Automattic/cortext/pull/627))
* Keep what each import skipped under Recent imports. ([#662](https://github.com/Automattic/cortext/pull/662))
* Update earlier database imports instead of copying them. ([#663](https://github.com/Automattic/cortext/pull/663))
* Import Notion pages with everything nested in them. ([#667](https://github.com/Automattic/cortext/pull/667))
* Copy Notion images and files into the media library. ([#668](https://github.com/Automattic/cortext/pull/668))
* Import several Notion collections at once. ([#672](https://github.com/Automattic/cortext/pull/672))
* Keep Notion relations between imported collections. ([#673](https://github.com/Automattic/cortext/pull/673))
* Import Notion callouts as callout blocks. ([#674](https://github.com/Automattic/cortext/pull/674))
* Recreate Notion rollups. ([#675](https://github.com/Automattic/cortext/pull/675))
* Recreate Notion formulas. ([#676](https://github.com/Automattic/cortext/pull/676))
* Import Notion IDs as ID properties. ([#678](https://github.com/Automattic/cortext/pull/678))
* Update earlier page imports instead of copying them. ([#684](https://github.com/Automattic/cortext/pull/684))
* Import Notion Files properties. ([#692](https://github.com/Automattic/cortext/pull/692))
* Add a Place property and bring Notion places across. ([#693](https://github.com/Automattic/cortext/pull/693))
* Bring in the first view of each Notion database. ([#697](https://github.com/Automattic/cortext/pull/697))
* Start Notion imports from a guided connection screen. ([#699](https://github.com/Automattic/cortext/pull/699))
* Pick what to import from Notion in one tree. ([#700](https://github.com/Automattic/cortext/pull/700))
* Follow Notion imports from one Imports list. ([#701](https://github.com/Automattic/cortext/pull/701))
* Open attached files from the files editor. ([#706](https://github.com/Automattic/cortext/pull/706))
* Keep Notion relations to collections imported before. ([#710](https://github.com/Automattic/cortext/pull/710))
* Keep Notion's created and edited dates on imported rows and pages. ([#715](https://github.com/Automattic/cortext/pull/715))
* Bring Notion tabs, meeting notes, colors and inline formats across. ([#716](https://github.com/Automattic/cortext/pull/716))
* Warn only about Notion links the import would lose. ([#717](https://github.com/Automattic/cortext/pull/717))
* Bring in Notion boards as boards. ([#724](https://github.com/Automattic/cortext/pull/724))
* Let a Person property hold people without an account. ([#725](https://github.com/Automattic/cortext/pull/725))
* Show Notion databases on pages with the view they had there. ([#726](https://github.com/Automattic/cortext/pull/726))
* Bring Notion's own icons across as SVG. ([#729](https://github.com/Automattic/cortext/pull/729))
* Import a Notion export file. ([#733](https://github.com/Automattic/cortext/pull/733))
* Bring a Notion export's databases in as collections. ([#734](https://github.com/Automattic/cortext/pull/734))
* Pick what to import from a Notion export. ([#735](https://github.com/Automattic/cortext/pull/735))
* Show linked databases from a Notion export as their collection. ([#742](https://github.com/Automattic/cortext/pull/742))
* Say why something wasn't imported in the import report. ([#744](https://github.com/Automattic/cortext/pull/744))
* Dry run a Notion import to see what it would leave out. ([#747](https://github.com/Automattic/cortext/pull/747))
* Show what needs a look first in the import report. ([#748](https://github.com/Automattic/cortext/pull/748))
* Match imported Notion people by name, and bring Created by across. ([#766](https://github.com/Automattic/cortext/pull/766))

Bug fixes:

**Canvas**

* Keep the session check out of the editor canvas. ([#680](https://github.com/Automattic/cortext/pull/680))

**Collections**

* Let the document abilities set properties from every trait. ([#583](https://github.com/Automattic/cortext/pull/583))
* Show a new trait's properties in one step, without the jump. ([#696](https://github.com/Automattic/cortext/pull/696))
* Keep each group together in grouped collection views. ([#698](https://github.com/Automattic/cortext/pull/698))
* Open links and related documents from editable cells. ([#703](https://github.com/Automattic/cortext/pull/703))
* Close a cell editor when its own button closes the dropdown. ([#709](https://github.com/Automattic/cortext/pull/709))
* Keep built-in properties out of Add property. ([#711](https://github.com/Automattic/cortext/pull/711))
* Keep list rows on one line when many properties are visible. ([#727](https://github.com/Automattic/cortext/pull/727))
* Stop treating a row's first collection as its only one. ([#730](https://github.com/Automattic/cortext/pull/730))
* Only show a row's collection when I can read it. ([#737](https://github.com/Automattic/cortext/pull/737))
* Refuse archived documents in an archived collection. ([#739](https://github.com/Automattic/cortext/pull/739))

**Desktop**

* Keep local links in the desktop app's main window. ([#705](https://github.com/Automattic/cortext/pull/705))

**Other**

* Unbreak the Notion import rights test on main. ([#687](https://github.com/Automattic/cortext/pull/687))
* Nest Notion items that sit in a column or toggle under their page. ([#704](https://github.com/Automattic/cortext/pull/704))
* Keep documents that live elsewhere when a Notion database syncs again. ([#731](https://github.com/Automattic/cortext/pull/731))
* Keep documents other imports brought in when a Notion page syncs again. ([#740](https://github.com/Automattic/cortext/pull/740))
* Say when Notion lost a file instead of blaming its type. ([#750](https://github.com/Automattic/cortext/pull/750))

= 0.5.1 =
Bug fixes:

**Collections**

* Take rows created before 0.5 out of the sidebar. ([#660](https://github.com/Automattic/cortext/pull/660))

= 0.5.0 =
Enhancements:

**Canvas**

* Show who created and last edited a document behind a clock in the top bar. ([#616](https://github.com/Automattic/cortext/pull/616))

**Collections**

* Show the collection a multi-trait row was opened from in the breadcrumb. ([#560](https://github.com/Automattic/cortext/pull/560))
* Show rows that belong to several collections in the sample workspace. ([#569](https://github.com/Automattic/cortext/pull/569))
* Let a page in the tree take traits through the traits endpoint. ([#577](https://github.com/Automattic/cortext/pull/577))
* Let a collection be a kind of another collection. ([#584](https://github.com/Automattic/cortext/pull/584))
* Report which trait brings each inherited trait on a document. ([#585](https://github.com/Automattic/cortext/pull/585))
* Bring a collection's documents along when it becomes a kind of another. ([#586](https://github.com/Automattic/cortext/pull/586))
* Treat a page with traits as a page in the editor and sidebar. ([#589](https://github.com/Automattic/cortext/pull/589))
* Give collections a singular name for their documents. ([#596](https://github.com/Automattic/cortext/pull/596))
* Filter and sort by Created, Last edited and who made them. ([#600](https://github.com/Automattic/cortext/pull/600))
* Show Kind of in the sample workspace. ([#618](https://github.com/Automattic/cortext/pull/618))
* Use one inspector for every document. ([#619](https://github.com/Automattic/cortext/pull/619))
* Explain traits where they act. ([#640](https://github.com/Automattic/cortext/pull/640))
* Keep sample books and music under Library. ([#650](https://github.com/Automattic/cortext/pull/650))
* Show more of Cortext in the sample workspace. ([#652](https://github.com/Automattic/cortext/pull/652))

**Shell**

* Describe search, collections and rows as abilities. ([#550](https://github.com/Automattic/cortext/pull/550))
* Create, edit, move, archive and trash documents through abilities. ([#554](https://github.com/Automattic/cortext/pull/554))
* Replace the beta notice with a guided tour. ([#645](https://github.com/Automattic/cortext/pull/645))

**Other**

* Let a row belong to several collections through traits. ([#499](https://github.com/Automattic/cortext/pull/499))
* Move the peek between side, center and full screen without reloading it. ([#535](https://github.com/Automattic/cortext/pull/535))
* Show each trait as the header of its property group. ([#562](https://github.com/Automattic/cortext/pull/562))
* Add a Traits view that lists every trait and opens its collection. ([#570](https://github.com/Automattic/cortext/pull/570))
* Apply a trait by typing # in a row. ([#575](https://github.com/Automattic/cortext/pull/575))
* Add Kind of to the collection settings. ([#587](https://github.com/Automattic/cortext/pull/587))
* Show where an inherited trait comes from on a document. ([#591](https://github.com/Automattic/cortext/pull/591))
* Show what each trait is a kind of and relates to in the Traits view. ([#613](https://github.com/Automattic/cortext/pull/613))
* Add a trait to a page from its title. ([#617](https://github.com/Automattic/cortext/pull/617))
* Remove one relation link instead of rewriting them all when a document is deleted. ([#623](https://github.com/Automattic/cortext/pull/623))

Bug fixes:

**Canvas**

* Finish loading rows opened from a scrolled canvas. ([#654](https://github.com/Automattic/cortext/pull/654))

**Collections**

* Load traits only for rows. ([#559](https://github.com/Automattic/cortext/pull/559))
* Keep the traits of a locked row read-only. ([#563](https://github.com/Automattic/cortext/pull/563))
* Show picked times on the site's clock everywhere. ([#573](https://github.com/Automattic/cortext/pull/573))
* Leave tracks out of the compact sample workspace. ([#574](https://github.com/Automattic/cortext/pull/574))
* Line trait group headers up with the property columns. ([#595](https://github.com/Automattic/cortext/pull/595))
* Keep accents, quotes and symbols in option names and formulas. ([#621](https://github.com/Automattic/cortext/pull/621))
* Save text and links exactly as typed. ([#622](https://github.com/Automattic/cortext/pull/622))
* Keep a collection's settings when duplicating it. ([#632](https://github.com/Automattic/cortext/pull/632))
* Stop rows becoming collections, Kind of loops, and unchecked inherited traits. ([#633](https://github.com/Automattic/cortext/pull/633))
* Finish a collection's Kind of link when the tab closes halfway. ([#634](https://github.com/Automattic/cortext/pull/634))
* Hide archived traits on pages and let inherited ones go. ([#635](https://github.com/Automattic/cortext/pull/635))
* Keep traits removed elsewhere from coming back, and undo the whole add. ([#636](https://github.com/Automattic/cortext/pull/636))
* Keep backslashes when duplicating documents. ([#638](https://github.com/Automattic/cortext/pull/638))
* Add a property to the trait you pick on a document. ([#639](https://github.com/Automattic/cortext/pull/639))
* Say Unarchive or Restore in document reorder errors. ([#641](https://github.com/Automattic/cortext/pull/641))
* Pick Kind of traits with the Add trait picker. ([#643](https://github.com/Automattic/cortext/pull/643))

**Shell**

* Line up the buttons in the delete permanently dialog. ([#637](https://github.com/Automattic/cortext/pull/637))

**Other**

* Show relation chips to logged-out visitors again. ([#551](https://github.com/Automattic/cortext/pull/551))
* Show the icon and cover on sample documents nobody has opened. ([#556](https://github.com/Automattic/cortext/pull/556))
* Keep accented text and long decimals from breaking the property index. ([#624](https://github.com/Automattic/cortext/pull/624))

= 0.4.0 =
Enhancements:

**Collections**

* Mute relation chips that point to archived documents. ([#481](https://github.com/Automattic/cortext/pull/481))
* Edit a rollup's relation, target and calculation after creating it. ([#510](https://github.com/Automattic/cortext/pull/510))

**Shell**

* Archive and restore documents from the workspace. ([#468](https://github.com/Automattic/cortext/pull/468))
* Preview the highlighted document in the command palette. ([#472](https://github.com/Automattic/cortext/pull/472))
* Record who trashed each document and add an Empty trash endpoint. ([#488](https://github.com/Automattic/cortext/pull/488))
* Give Trash its own view. ([#493](https://github.com/Automattic/cortext/pull/493))
* Give Archived its own view. ([#498](https://github.com/Automattic/cortext/pull/498))
* Open document actions on right-click in the sidebar. ([#512](https://github.com/Automattic/cortext/pull/512))

**Performance**

* Only load the Published list while its pane is open. ([#469](https://github.com/Automattic/cortext/pull/469))
* Fetch only the fields the shell's document lists use. ([#470](https://github.com/Automattic/cortext/pull/470))
* Look up default post meta by key instead of scanning every registered key. ([#475](https://github.com/Automattic/cortext/pull/475))
* Make the collection flag free in document lists. ([#477](https://github.com/Automattic/cortext/pull/477))
* Read each document's meta from its own fields only. ([#485](https://github.com/Automattic/cortext/pull/485))
* Show edited cell values as soon as the save returns. ([#491](https://github.com/Automattic/cortext/pull/491))

**Other**

* Record who archived each document and show archived rows in archived collections. ([#494](https://github.com/Automattic/cortext/pull/494))
* Skip rewriting formula values that didn't change. ([#502](https://github.com/Automattic/cortext/pull/502))
* Use one vocabulary across the interface. ([#509](https://github.com/Automattic/cortext/pull/509))

Bug fixes:

**Canvas**

* Keep collection pages intact when the editor loads after the page. ([#490](https://github.com/Automattic/cortext/pull/490))

**Collections**

* Show properties on rows archived or trashed before anyone opened them. ([#473](https://github.com/Automattic/cortext/pull/473))
* Reach collections past the first 100 in pickers and breadcrumbs. ([#478](https://github.com/Automattic/cortext/pull/478))
* Update rollups when the field they read changes. ([#500](https://github.com/Automattic/cortext/pull/500))
* Stop the posts endpoint from changing a field's structure. ([#508](https://github.com/Automattic/cortext/pull/508))
* Show the lock on locked rows and keep their height. ([#511](https://github.com/Automattic/cortext/pull/511))
* Create every document with the properties block. ([#524](https://github.com/Automattic/cortext/pull/524))

**Shell**

* Say when restoring makes nested documents public again. ([#476](https://github.com/Automattic/cortext/pull/476))

**Other**

* Stop Notion imports and row reordering from writing into hidden collections. ([#479](https://github.com/Automattic/cortext/pull/479))
* Keep edits made right before archiving or trashing a document. ([#480](https://github.com/Automattic/cortext/pull/480))
* Prevent documents that open blank from overwriting their content. ([#486](https://github.com/Automattic/cortext/pull/486))
* Reject REST edits to trashed documents. ([#496](https://github.com/Automattic/cortext/pull/496))
* Keep inspector labels readable in dark mode. ([#504](https://github.com/Automattic/cortext/pull/504))
* Show document actions in the collection and row inspectors. ([#505](https://github.com/Automattic/cortext/pull/505))
* Check read access to a collection before listing its rows. ([#549](https://github.com/Automattic/cortext/pull/549))

= 0.3.0 =
Enhancements:

**Shell**

* Archiving documents: Add server support (no UI yet). ([#425](https://github.com/Automattic/cortext/pull/425))

**Desktop**

* Desktop: Build the bundled PHP runtime on Windows. ([#408](https://github.com/Automattic/cortext/pull/408))

**Other**

* Upgrade support to WordPress 7.1. ([#447](https://github.com/Automattic/cortext/pull/447))
* I18n: Prepare Cortext for WordPress.org translations. ([#448](https://github.com/Automattic/cortext/pull/448))

Bug fixes:

**Canvas**

* Keep the block toolbar from covering DataViews menus. ([#418](https://github.com/Automattic/cortext/pull/418))

**Collections**

* Overlapping nested menus in the editor. ([#416](https://github.com/Automattic/cortext/pull/416))
* Trim the document properties inset to fit the drag handle. ([#417](https://github.com/Automattic/cortext/pull/417))
* Fix Collection pagination styles. ([#429](https://github.com/Automattic/cortext/pull/429))

**Shell**

* Keep sidebar document titles and icons in sync. ([#449](https://github.com/Automattic/cortext/pull/449))

**Other**

* A11y: Move focus into documents opened from the sidebar. ([#419](https://github.com/Automattic/cortext/pull/419))
* Keep archived content read-only. ([#430](https://github.com/Automattic/cortext/pull/430))
* Keep mention icons when moving the caret. ([#431](https://github.com/Automattic/cortext/pull/431))

= 0.2.0 =
Enhancements:

**Canvas**

* Add inline document mentions. ([#376](https://github.com/Automattic/cortext/pull/376))
* Add backlinks for document mentions. ([#379](https://github.com/Automattic/cortext/pull/379))

**Collections**

* Add formula fields to collections. ([#274](https://github.com/Automattic/cortext/pull/274))

**Shell**

* Add sidebar settings view mode. ([#385](https://github.com/Automattic/cortext/pull/385))
* Add experiment controls to Cortext settings. ([#388](https://github.com/Automattic/cortext/pull/388))

**Desktop**

* Desktop: Add desktop auto-updates. ([#381](https://github.com/Automattic/cortext/pull/381))
* Desktop: authenticate local runtime requests. ([#397](https://github.com/Automattic/cortext/pull/397))
* Desktop: assign each profile a runtime origin. ([#403](https://github.com/Automattic/cortext/pull/403))
* Desktop: Remove POSIX dependencies from snapshots and runtime. ([#404](https://github.com/Automattic/cortext/pull/404))
* Desktop: Build the snapshot on Windows. ([#405](https://github.com/Automattic/cortext/pull/405))
* Desktop: lock down and test the packaged app. ([#407](https://github.com/Automattic/cortext/pull/407))

**Performance**

* Performance: Calculate table footer totals on the server. ([#378](https://github.com/Automattic/cortext/pull/378))
* Perf: Lazy-load and paginate the sidebar tree. ([#380](https://github.com/Automattic/cortext/pull/380))
* Perf: Add an ID-only response for rows. ([#393](https://github.com/Automattic/cortext/pull/393))

= 0.1.1 =
Patch release for the 0.1 beta line. In this release:

* Added richer demo content entry points for empty workspaces.
* Fixed row reordering so the first drag works in scrolled collections.
* Fixed canvas flicker when opening or leaving row documents.
* Moved the Cortext admin menu below the core WordPress items.
* Improved release packaging and automation for distributed builds.

= 0.1.0 =
First public beta. In this release you can:

* Write nested documents in the WordPress block editor.
* Create typed collections and switch between table, grid, and list views.
* Edit rows inline, and connect entries with relation fields and rollups.
* Embed collection views inside documents.
* Publish Cortext pages with your active WordPress theme.
