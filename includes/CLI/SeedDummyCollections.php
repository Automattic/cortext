<?php
/**
 * WP-CLI command to seed sample collections and pages.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\CLI;

defined( 'ABSPATH' ) || exit;

use Cortext\CLI\Dev\SeedImageFetcher;
use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Editor\PropertyBindings;
use Cortext\Editor\RevisionThrottle;
use Cortext\FieldValues\FieldValueStore;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\Fields\DateValue;
use Cortext\Fields\FieldDefaults;
use Cortext\Fields\OptionGroups;
use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\Formula\FormulaError;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\Media\CortextMedia;
use Cortext\Mention\Mention;
use Cortext\MetaJson;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\SampleContent;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Relations;
use Cortext\Rest\RestoreRevisionController;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Templates;

final class SeedDummyCollections {

	private const WORKSPACE_HOME_META_KEY = 'cortext_workspace_home';
	private const FAVORITES_META_KEY      = 'cortext_favorites';

	// Marks a binding key that names a property instead of its ID, until the
	// template knows its collection.
	private const BOUND_PROPERTY_PREFIX = 'property:';

	/**
	 * Marks a sample example the seeder applies only once (a default, a
	 * trait, an archive, a lock), so someone who undoes it keeps it undone.
	 */
	private const SEEDED_ONCE_META          = '_cortext_seeded_once';
	private const SEEDED_HISTORY_META       = '_cortext_seeded_history';
	private const PAGE_CONTENT_VERSION      = 'public-beta-page-seed-2026-12-08-child-page-links';
	private const ENTRY_CONTENT_VERSION     = 'public-beta-row-seed-2026-06-02-humanized';
	private const SEED_LOOKUP_POST_STATUSES = array(
		'draft',
		'private',
		'publish',
		Documents::STATUS_ARCHIVED,
	);

	/**
	 * A flag drawn as an `svg` icon, the shape imported Notion icons take.
	 */
	private const FLAG_ICON = array(
		'type'    => 'svg',
		'viewBox' => '0 0 20 20',
		'paths'   => array(
			array( 'd' => 'M4 2h1.5v16H4zM6.5 3H16l-2.25 3.5L16 10H6.5z' ),
		),
		'color'   => 'blue',
	);

	/**
	 * What one document of each sample collection is called, by seed slug.
	 */
	private const SINGULAR_NAMES = array(
		'authors'         => 'Author',
		'publishers'      => 'Publisher',
		'books'           => 'Book',
		'musicians'       => 'Musician',
		'labels'          => 'Label',
		'albums'          => 'Album',
		'tracks'          => 'Track',
		'people'          => 'Team member',
		'projects'        => 'Project',
		'tasks'           => 'Task',
		'bugs'            => 'Bug',
		'recommendations' => 'Recommendation',
		'notes'           => 'Note',
		'meetings'        => 'Meeting',
	);

	/**
	 * Which sample collection each one is a kind of, by seed slug: every bug
	 * is a task.
	 */
	private const KIND_OF = array(
		'bugs' => 'tasks',
	);

	private bool $seed_full_dataset = false;
	private bool $fetch_real_images = false;
	private bool $for_onboarding    = false;
	private array $messages         = array();

	private ?SeedImageFetcher $image_fetcher = null;

	/**
	 * Runs the compact offline sample seed and returns log messages for
	 * non-CLI callers such as the onboarding REST endpoint.
	 *
	 * @return array<int,array{level:string,message:string}>
	 */
	public function seed_sample_content(): array {
		$this->messages       = array();
		$this->for_onboarding = true;
		$this->__invoke( array(), array() );

		return $this->messages;
	}

	/**
	 * Seeds connected sample collections (books/authors/publishers,
	 * music/albums/labels, projects/tasks/people) plus a realistic page
	 * hierarchy with embedded collection views.
	 *
	 * A few rows belong to several collections at once: bug tasks also sit in
	 * Bugs, some books and albums in Recommendations, two musicians in
	 * Authors, and meeting notes in Meetings. Bugs is a kind of Tasks, so
	 * every bug is also a task.
	 *
	 * Idempotent: skips anything that already exists, unless --reset is passed.
	 *
	 * ## OPTIONS
	 *
	 * [--reset]
	 * : Delete all Cortext data, workspace home preferences, and sidebar favorites before seeding.
	 * Prompts for confirmation unless --force is also passed.
	 *
	 * [--force]
	 * : Skip the confirmation prompt when using --reset.
	 *
	 * [--full]
	 * : Seed the full sample catalog. By default, only a compact set of
	 * representative rows is seeded.
	 *
	 * [--prefetch-icons]
	 * : Resolve every row icon URL and download the image into
	 * `seed-assets/icons/` so the file is bundled in the repo. Future seed
	 * runs short-circuit to the bundled file via `ensure_attachment_from_path`,
	 * so worktrees come up in seconds without hitting Wikidata or Picsum.
	 * Combine with `--full` to bundle the entire catalog.
	 *
	 * Bundled images ship in the repo, so keep them CC0 or public domain.
	 * The live sources used for quick local samples are not always safe to
	 * commit. The current bundle uses CC0 art from the Met, plus public-domain
	 * covers and illustrations for the Jane Austen rows; see
	 * `seed-assets/CREDITS.md`. If you re-prefetch, replace anything new with
	 * CC0 or public-domain artwork before committing it.
	 *
	 * [--with-real-images]
	 * : Real-images mode: skip the bundle and fetch each row's real image
	 * live. Authors/musicians get their Wikimedia Commons portrait; books and
	 * albums get the real cover from Open Library or the Cover Art Archive,
	 * used as both the cover and the icon (a picsum photo fills in when no
	 * match is found). A row cover bundled in `seed-assets/covers/` still
	 * takes precedence over the fetched one.
	 * Cached via WP transients so a `--reset` reseed reuses prior lookups.
	 * Images stay in the WP media library, never in the repo, so the
	 * plugin doesn't redistribute publishers' artwork.
	 *
	 * [--prefetch-covers]
	 * : Like `--prefetch-icons` but for real covers. Downloads each book/album
	 * cover into `seed-assets/covers/` so worktrees can ship offline. Existing
	 * bundle files are preserved, so manually-curated covers (e.g., a public-
	 * domain stand-in) survive prefetching.
	 *
	 * ## EXAMPLES
	 *
	 *     wp cortext seed
	 *     wp cortext seed --full
	 *     wp cortext seed --reset
	 *     wp cortext seed --reset --force
	 *     wp cortext seed --reset --force --full
	 *     wp cortext seed --prefetch-icons --full
	 *     wp cortext seed --reset --force --with-real-images
	 *     wp cortext seed --prefetch-covers --full
	 *
	 * @when after_wp_load
	 *
	 * @param array $args       Positional arguments.
	 * @param array $assoc_args Associative arguments.
	 */
	public function __invoke( array $args, array $assoc_args ): void {
		if ( self::get_flag_value( $assoc_args, 'prefetch-icons', false ) ) {
			$full = self::get_flag_value( $assoc_args, 'full', false );
			$this->require_image_fetcher()->prefetch_icons( $this->prefetch_collections( $full ) );
			return;
		}

		if ( self::get_flag_value( $assoc_args, 'prefetch-covers', false ) ) {
			$full = self::get_flag_value( $assoc_args, 'full', false );
			$this->require_image_fetcher()->prefetch_covers( $this->prefetch_collections( $full ) );
			return;
		}

		$this->fetch_real_images = self::get_flag_value( $assoc_args, 'with-real-images', false );
		if ( $this->fetch_real_images && ! class_exists( SeedImageFetcher::class ) ) {
			$this->warning( 'Real images need the Cortext development tooling under includes/CLI/Dev/, which ships only in the repository, not the plugin package. Seeding with the bundled images instead.' );
			$this->fetch_real_images = false;
		}
		if ( $this->fetch_real_images ) {
			$this->image_fetcher = new SeedImageFetcher( $this->book_author_relations(), $this->album_artist_relations(), true );
		}

		// Run as an administrator so seeded entries get a real `post_author`
		// (otherwise CLI's user-0 context produces empty Created by /
		// Last edited by columns) and `DocumentLastEditor` records
		// `_modified_by` against the same user.
		$seed_user_id = $this->default_seed_user_id();
		wp_set_current_user( $seed_user_id );

		$this->seed_full_dataset = self::get_flag_value( $assoc_args, 'full', false );

		if ( self::get_flag_value( $assoc_args, 'reset', false ) ) {
			$this->confirm(
				'This will delete all Cortext collections, fields, entries, pages, workspace home preferences, and sidebar favorites. Continue?',
				array( 'yes' => self::get_flag_value( $assoc_args, 'force', false ) )
			);
			$this->reset();
		}

		$collections = array_merge(
			$this->literature_collections(),
			$this->music_collections(),
			$this->work_collections()
		);
		if ( $this->seed_full_dataset ) {
			$this->log( 'Seeding full sample dataset.' );
		} else {
			$this->log( 'Seeding compact sample dataset. Pass --full to include every sample row.' );
			$collections = $this->compact_collection_entries( $collections );
		}
		if ( $this->fetch_real_images ) {
			$this->log( 'Row images: bundle first, then live Wikimedia Commons / Open Library / Cover Art Archive for misses (per-file license, see each source).' );
		} else {
			$this->log( 'Row images: bundle only (offline). Pass --with-real-images for live Wikimedia / Open Library / Cover Art Archive lookups, or --prefetch-icons to extend the bundle.' );
		}

		$collection_ids = array();
		foreach ( $collections as $spec ) {
			$collection_ids[ $spec['slug'] ] = $this->seed_collection( $spec );
		}

		// Relation targets are looked up by trait, so shared rows join their
		// other collections before any relation is seeded.
		$this->seed_shared_traits( $collection_ids );
		$this->seed_kind_of_links( $collection_ids );
		$this->seed_relationship_examples( $collection_ids );
		$this->seed_formula_examples( $collection_ids );
		$this->seed_field_defaults( $collection_ids );

		$column_orders = $this->canonical_column_orders();
		foreach ( $collection_ids as $slug => $collection_id ) {
			if ( $collection_id < 1 || empty( $column_orders[ $slug ] ) ) {
				continue;
			}
			$this->reorder_collection_fields_by_titles( $collection_id, $column_orders[ $slug ] );
		}

		$workspace_page_id = $this->seed_pages( $collection_ids );
		$this->seed_collection_views( $collection_ids );
		$this->nest_collections_under_pages( $collection_ids );
		$this->seed_templates( $collection_ids );
		$this->seed_page_traits( $collection_ids );
		$this->seed_row_subpages();
		$this->seed_lifecycle_examples();
		$this->seed_history_examples( $collection_ids );
		$this->seed_workspace_home( $seed_user_id, $workspace_page_id );
		$this->seed_favorites( $seed_user_id, $workspace_page_id );
		$this->seed_scf_examples();

		$this->success( 'Seeding complete.' );
	}

	/**
	 * Builds the collections the prefetch routines walk, honoring `--full`.
	 *
	 * @param bool $full Whether to include every sample row.
	 * @return array<int,array<string,mixed>>
	 */
	private function prefetch_collections( bool $full ): array {
		$collections = array_merge( $this->literature_collections(), $this->music_collections() );
		if ( ! $full ) {
			$collections = $this->compact_collection_entries( $collections );
		}
		return $collections;
	}

	/**
	 * Returns the developer-only image fetcher, or aborts with an explanation
	 * when it is absent. The fetcher lives under `includes/CLI/Dev/`, which the
	 * distributed plugin omits, so real-image fetching and prefetching only
	 * work from a checkout of the repository.
	 */
	private function require_image_fetcher(): SeedImageFetcher {
		if ( ! class_exists( SeedImageFetcher::class ) ) {
			$this->error( 'Prefetching needs the Cortext development tooling under includes/CLI/Dev/, which is not part of the distributed plugin. Run this command from a checkout of the repository.' );
		}
		return new SeedImageFetcher( $this->book_author_relations(), $this->album_artist_relations() );
	}

	/**
	 * Lightweight flag reader so the seeder can run both under WP-CLI and REST.
	 *
	 * @param array<string,mixed> $assoc_args Associative arguments.
	 * @param string              $name       Flag name.
	 * @param mixed               $fallback   Fallback value.
	 */
	private static function get_flag_value( array $assoc_args, string $name, mixed $fallback = false ): mixed {
		if ( function_exists( 'WP_CLI\\Utils\\get_flag_value' ) ) {
			return \WP_CLI\Utils\get_flag_value( $assoc_args, $name, $fallback );
		}

		return array_key_exists( $name, $assoc_args ) ? $assoc_args[ $name ] : $fallback;
	}

	/**
	 * Confirms destructive CLI-only actions.
	 *
	 * @param string              $message Confirmation message.
	 * @param array<string,mixed> $options Confirmation options.
	 * @throws \RuntimeException When confirmation is required outside WP-CLI.
	 */
	private function confirm( string $message, array $options = array() ): void {
		if ( class_exists( '\WP_CLI' ) ) {
			\WP_CLI::confirm( $message, $options );
			return;
		}

		if ( empty( $options['yes'] ) ) {
			// phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- Exception message is returned to REST/CLI callers, not rendered here.
			throw new \RuntimeException( $message );
		}
	}

	private function log( string $message ): void {
		$this->messages[] = array(
			'level'   => 'info',
			'message' => $message,
		);

		if ( class_exists( '\WP_CLI' ) ) {
			\WP_CLI::log( $message );
		}
	}

	private function warning( string $message ): void {
		$this->messages[] = array(
			'level'   => 'warning',
			'message' => $message,
		);

		if ( class_exists( '\WP_CLI' ) ) {
			\WP_CLI::warning( $message );
		}
	}

	private function success( string $message ): void {
		$this->messages[] = array(
			'level'   => 'success',
			'message' => $message,
		);

		if ( class_exists( '\WP_CLI' ) ) {
			\WP_CLI::success( $message );
		}
	}

	private function error( string $message ): void {
		if ( class_exists( '\WP_CLI' ) ) {
			\WP_CLI::error( $message );
		}

		// phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- Exception message is returned to REST/CLI callers, not rendered here.
		throw new \RuntimeException( $message );
	}

	/**
	 * Anchors seeded collections under a thematic page so the sidebar tree
	 * shows them as children instead of as top-level siblings. Matches what
	 * the data-view block's `CollectionCreator` does when a user creates a
	 * collection from inside a page (sets `post_parent` to that page).
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function nest_collections_under_pages( array $collection_ids ): void {
		$map = array(
			'projects'        => 'Team Workspace',
			'tasks'           => 'Team Workspace',
			'people'          => 'Team Workspace',
			'bugs'            => 'Team Workspace',
			'recommendations' => 'Team Workspace',
			'notes'           => 'Team notes',
			'meetings'        => 'Team notes',
			'books'           => 'Bookshelf',
			'authors'         => 'Bookshelf',
			'publishers'      => 'Bookshelf',
			'albums'          => 'Music Catalog',
			'tracks'          => 'Music Catalog',
			'musicians'       => 'Music Catalog',
			'labels'          => 'Music Catalog',
		);

		$page_ids = array();
		foreach ( array_unique( array_values( $map ) ) as $page_title ) {
			$page_ids[ $page_title ] = $this->find_seeded_page_id( $page_title );
		}

		foreach ( $map as $slug => $page_title ) {
			$collection_id = (int) ( $collection_ids[ $slug ] ?? 0 );
			$parent_id     = (int) ( $page_ids[ $page_title ] ?? 0 );
			if ( $collection_id < 1 || $parent_id < 1 ) {
				continue;
			}
			$collection = get_post( $collection_id );
			if ( ! $collection instanceof \WP_Post ) {
				continue;
			}
			if ( (int) $collection->post_parent !== $parent_id ) {
				wp_update_post(
					array(
						'ID'          => $collection_id,
						'post_parent' => $parent_id,
					)
				);
			}
			$this->archive_seeded_descendant_if_needed(
				$collection_id,
				$parent_id,
				ArchiveCascade::PARENT_MARKER_META
			);
		}
	}

	/**
	 * Returns the ID of the first administrator, or 1 as a fallback.
	 *
	 * Used to give the seed run a real user context so seeded entries
	 * have a recognizable `post_author` and `_modified_by`.
	 */
	private function default_seed_user_id(): int {
		$current_user_id = get_current_user_id();
		if ( $current_user_id > 0 ) {
			return $current_user_id;
		}

		$users = get_users(
			array(
				'role'   => 'administrator',
				'number' => 1,
				'fields' => array( 'ID' ),
			)
		);
		return $users ? (int) $users[0]->ID : 1;
	}

	/**
	 * Keeps the default seed light while preserving representative relations.
	 *
	 * @param array<int,array<string,mixed>> $collections Collection specs.
	 * @return array<int,array<string,mixed>>
	 */
	private function compact_collection_entries( array $collections ): array {
		$titles_by_slug = $this->compact_seed_entry_titles();

		foreach ( $collections as $index => $collection ) {
			$slug = (string) ( $collection['slug'] ?? '' );
			if ( '' === $slug || ! isset( $titles_by_slug[ $slug ] ) || empty( $collection['entries'] ) || ! is_array( $collection['entries'] ) ) {
				continue;
			}

			$allowed_titles                   = array_fill_keys( $titles_by_slug[ $slug ], true );
			$collections[ $index ]['entries'] = array_values(
				array_filter(
					$collection['entries'],
					static fn( array $entry ): bool => isset( $entry['title'] ) && isset( $allowed_titles[ (string) $entry['title'] ] )
				)
			);
		}

		return $collections;
	}

	/**
	 * Returns the row titles included by default.
	 *
	 * @return array<string,string[]>
	 */
	private function compact_seed_entry_titles(): array {
		$titles = array(
			'authors'    => array(
				'Jane Austen',
				'Virginia Woolf',
				'Franz Kafka',
				'Mary Shelley',
				'Gabriel Garcia Marquez',
				'Toni Morrison',
				'Terry Pratchett',
			),
			'publishers' => array(
				'Penguin Classics',
				'Vintage',
				'Everyman Library',
				'Gollancz',
				'Simon and Schuster',
				'Spiegel and Grau',
			),
			'books'      => array(
				'Pride and Prejudice',
				'Emma',
				'Persuasion',
				'Sense and Sensibility',
				'Mrs Dalloway',
				'The Trial',
				'Frankenstein',
				'One Hundred Years of Solitude',
				'Beloved',
				'The Colour of Magic',
				'Mort',
				'Guards! Guards!',
				'Small Gods',
				'Hogfather',
				'Going Postal',
				'The Beautiful Ones',
				'Miles: The Autobiography',
			),
			'musicians'  => array(
				'The Beatles',
				'Pink Floyd',
				'Prince',
				'Miles Davis',
				'Fall Out Boy',
				'Los Ángeles Azules',
			),
			'labels'     => array(
				'Apple Records',
				'Harvest',
				'Warner Bros. Records',
				'Columbia',
				'Fueled by Ramen',
				'Island',
				'Disa',
			),
			'albums'     => array(
				'Abbey Road',
				'Sgt. Peppers Lonely Hearts Club Band',
				'The Dark Side of the Moon',
				'The Wall',
				'Purple Rain',
				'Take This to Your Grave',
				'From Under the Cork Tree',
				'Infinity on High',
				'Save Rock and Roll',
				'El Listón de tu Pelo',
				'Cómo te voy a olvidar',
				'De Buenas Raíces',
				'Kind of Blue',
			),
			'tracks'     => array(
				'So What',
				'Blue in Green',
				'Come Together',
				'Here Comes the Sun',
				'Lucy in the Sky with Diamonds',
				'A Day in the Life',
				'Time',
				'Money',
				'Another Brick in the Wall, Part 2',
				'Comfortably Numb',
				'Let\'s Go Crazy',
				'When Doves Cry',
				'Dead on Arrival',
				'Grand Theft Autumn/Where Is Your Boy',
				'Dance, Dance',
				'Sugar, We\'re Goin Down',
				'The Take Over, the Breaks Over',
				'This Ain\'t a Scene, It\'s an Arms Race',
				'The Phoenix',
				'My Songs Know What You Did in the Dark (Light Em Up)',
			),
			'people'     => array(
				'Miguel Fonseca',
				'Hector Prieto',
				'Nora Singh',
			),
			'projects'   => array(
				'Prepare public beta workspace',
				'Relation field polish',
				'Row detail editing',
				'Collection icon pass',
			),
			'tasks'      => array(
				'Connect catalog records',
				'Review author rollups',
				'Review album rollups',
				'Refresh welcome page copy',
				'Add guide pages to the tour',
				'Review ownership relations',
				'Check relation fields in row detail',
				'Review empty date displays',
				'Refresh guide pages after edits',
				'Check collection icons in the sidebar',
			),
			'notes'      => array(
				'Naming ideas for saved views',
				'How we write UI copy',
				'Sample data checklist',
				'Public beta kickoff',
				'Weekly sync, June 9',
				'Relation polish retro',
			),
		);

		// A shared row counts as a compact row of every collection it joins,
		// so the relations that point at it survive the compact filter.
		foreach ( $this->shared_trait_rows() as $row ) {
			if ( ! in_array( $row['title'], $titles[ $row['slug'] ] ?? array(), true ) ) {
				continue;
			}
			foreach ( array_keys( $row['traits'] ) as $trait_slug ) {
				$titles[ $trait_slug ][] = $row['title'];
			}
		}

		return $titles;
	}

	/**
	 * Returns the rows that belong to more than one collection. Each row is
	 * seeded by its home collection (`slug`) and then joins the collections
	 * under `traits`, taking the values listed for their fields.
	 *
	 * @return array<int,array{slug:string,title:string,traits:array<string,array<string,mixed>>}>
	 */
	private function shared_trait_rows(): array {
		return array(
			array(
				'slug'   => 'musicians',
				'title'  => 'Prince',
				'traits' => array(
					'authors' => array(
						'Country' => 'United States',
						'Born'    => 1958,
						'Era'     => 'Contemporary',
						'Genres'  => array( 'Memoir' ),
						'Notes'   => 'Started a memoir in his own handwriting; it was finished from his archive.',
					),
				),
			),
			array(
				'slug'   => 'musicians',
				'title'  => 'Miles Davis',
				'traits' => array(
					'authors' => array(
						'Country' => 'United States',
						'Born'    => 1926,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Memoir' ),
						'Notes'   => 'Told his own story as bluntly as he played, with Quincy Troupe writing it down.',
					),
				),
			),
			array(
				'slug'   => 'tasks',
				'title'  => 'Refresh guide pages after edits',
				'traits' => array(
					'bugs' => array(
						'Severity'           => 'Major',
						'Browser'            => array( 'Chrome', 'Firefox' ),
						'Reported'           => '2026-06-08',
						'Steps to reproduce' => 'Edit a guide page, refresh the workspace, and open the page again. The old copy is still there.',
					),
				),
			),
			array(
				'slug'   => 'tasks',
				'title'  => 'Review sidebar icon spacing',
				'traits' => array(
					'bugs' => array(
						'Severity'           => 'Minor',
						'Browser'            => array( 'Safari' ),
						'Reported'           => '2026-06-02',
						'Steps to reproduce' => 'Give a collection a long title and narrow the sidebar. The icon and the title overlap.',
					),
				),
			),
			array(
				'slug'   => 'tasks',
				'title'  => 'Review empty date displays',
				'traits' => array(
					'bugs' => array(
						'Severity'           => 'Minor',
						'Browser'            => array( 'Chrome', 'Safari' ),
						'Reported'           => '2026-06-11',
						'Steps to reproduce' => 'Open a project without dates in the table view. The empty Due cell looks like it is still loading.',
					),
				),
			),
			array(
				'slug'   => 'tasks',
				'title'  => 'Check collection home preference with icons',
				'traits' => array(
					'bugs' => array(
						'Severity'           => 'Major',
						'Browser'            => array( 'Firefox' ),
						'Reported'           => '2026-06-15',
						'Steps to reproduce' => 'Set a collection with an icon as the workspace home and reload. The home falls back to the first page.',
					),
				),
			),
			array(
				'slug'   => 'tasks',
				'title'  => 'Review cover image fallbacks',
				'traits' => array(
					'bugs' => array(
						'Severity'           => 'Critical',
						'Browser'            => array( 'Chrome', 'Firefox', 'Safari' ),
						'Reported'           => '2026-06-22',
						'Steps to reproduce' => 'Go offline and open an album without a bundled cover. The card stays blank instead of showing the fallback.',
					),
				),
			),
			array(
				'slug'   => 'books',
				'title'  => 'Mrs Dalloway',
				'traits' => array(
					'recommendations' => array(
						'Why'      => 'One day in London, and the whole book fits inside it.',
						'Added on' => '2026-05-12',
					),
				),
			),
			array(
				'slug'   => 'books',
				'title'  => 'Frankenstein',
				'traits' => array(
					'recommendations' => array(
						'Why'      => 'Still the sharpest argument about what makers owe the things they make.',
						'Added on' => '2026-05-20',
					),
				),
			),
			array(
				'slug'   => 'books',
				'title'  => 'Small Gods',
				'traits' => array(
					'recommendations' => array(
						'Why'      => 'The way into Discworld if you only read one.',
						'Added on' => '2026-06-03',
					),
				),
			),
			array(
				'slug'   => 'albums',
				'title'  => 'Abbey Road',
				'traits' => array(
					'recommendations' => array(
						'Why'      => 'Side two is the reason to listen in order.',
						'Added on' => '2026-05-15',
					),
				),
			),
			array(
				'slug'   => 'albums',
				'title'  => 'The Dark Side of the Moon',
				'traits' => array(
					'recommendations' => array(
						'Why'      => 'Headphones on, one sitting, no shuffle.',
						'Added on' => '2026-05-28',
					),
				),
			),
			array(
				'slug'   => 'albums',
				'title'  => 'Purple Rain',
				'traits' => array(
					'recommendations' => array(
						'Why'      => 'Every track could have been the single.',
						'Added on' => '2026-06-09',
					),
				),
			),
			array(
				'slug'   => 'notes',
				'title'  => 'Public beta kickoff',
				'traits' => array(
					'meetings' => array(
						'Date' => '2026-06-02T10:00:00/2026-06-02T11:00:00',
						'Type' => 'Planning',
					),
				),
			),
			array(
				'slug'   => 'notes',
				'title'  => 'Weekly sync, June 9',
				'traits' => array(
					'meetings' => array(
						'Date' => '2026-06-09T09:30:00/2026-06-09T10:00:00',
						'Type' => 'Weekly sync',
					),
				),
			),
			array(
				'slug'   => 'notes',
				'title'  => 'Relation polish retro',
				'traits' => array(
					'meetings' => array(
						'Date' => '2026-06-19T16:00:00/2026-06-19T17:00:00',
						'Type' => 'Retro',
					),
				),
			),
		);
	}

	/**
	 * Returns the shared rows this run seeds: all of them with `--full`,
	 * otherwise only those whose home row is part of the compact set.
	 *
	 * @return array<int,array{slug:string,title:string,traits:array<string,array<string,mixed>>}>
	 */
	private function seeded_shared_trait_rows(): array {
		$rows = $this->shared_trait_rows();
		if ( $this->seed_full_dataset ) {
			return $rows;
		}

		$titles = $this->compact_seed_entry_titles();

		return array_values(
			array_filter(
				$rows,
				static fn( array $row ): bool => in_array( $row['title'], $titles[ $row['slug'] ] ?? array(), true )
			)
		);
	}

	private function select_field( array $options ): array {
		return array(
			'type'    => 'select',
			'options' => $this->field_options( $options ),
		);
	}

	/**
	 * Builds a Status field spec: a select whose options sit in the fixed
	 * workflow groups, some with an icon of their group.
	 *
	 * @param array<string,array<string,string>> $groups Group id => label => color.
	 * @param array<string,string>               $icons  Label => icon id.
	 */
	private function status_field( array $groups, array $icons = array() ): array {
		$options = array();
		foreach ( $groups as $group => $group_options ) {
			foreach ( $this->field_options( $group_options ) as $option ) {
				$option['group'] = $group;
				if ( isset( $icons[ $option['label'] ] ) ) {
					$option['icon'] = $icons[ $option['label'] ];
				}
				$options[] = $option;
			}
		}
		return array(
			'type'          => 'select',
			'status_groups' => true,
			'options'       => OptionGroups::assign( $options, true ),
		);
	}

	private function multiselect_field( array $options ): array {
		return array(
			'type'    => 'multiselect',
			'options' => $this->field_options( $options ),
		);
	}

	/**
	 * Builds a number field spec with a stored `number_format` so the cell
	 * renders with the chosen visualization (bar/ring/percent/etc.) at seed
	 * time. The `$format` array goes through `wp_json_encode` and lands on
	 * the field post's `number_format` meta.
	 *
	 * @param array<string,mixed> $format Format config (e.g. `['display' => 'bar']`).
	 */
	private function number_field( array $format ): array {
		return array(
			'type'          => 'number',
			'number_format' => $format,
		);
	}

	/**
	 * Builds a place value: the text a place property shows and the
	 * coordinates its map link points at.
	 *
	 * @param string $name Place name.
	 * @param float  $lat  Latitude.
	 * @param float  $lon  Longitude.
	 * @return array{name:string,coords:string}
	 */
	private function place( string $name, float $lat, float $lon ): array {
		return array(
			'name'   => $name,
			'coords' => PlaceValue::format_coords( $lat, $lon ),
		);
	}

	/**
	 * Builds option records from `label => color` maps.
	 *
	 * @param array<string,string> $options Options keyed by display label.
	 * @return array<int,array{value:string,label:string,color:string}>
	 */
	private function field_options( array $options ): array {
		$records = array();
		foreach ( $options as $label => $color ) {
			$records[] = array(
				'value' => (string) $label,
				'label' => (string) $label,
				'color' => (string) $color,
			);
		}
		return $records;
	}

	/**
	 * Returns the literature collection specs.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	private function literature_collections(): array {
		return array(
			array(
				'title'   => 'Authors',
				'slug'    => 'authors',
				'icon'    => '✍️',
				'fields'  => array(
					'Country' => 'text',
					'Born'    => 'number',
					'Era'     => $this->select_field(
						array(
							'Classical'     => 'purple',
							'Regency'       => 'orange',
							'Modernist'     => 'blue',
							'Postwar'       => 'green',
							'Contemporary'  => 'pink',
							'Golden Age SF' => 'yellow',
						)
					),
					'Genres'  => $this->multiselect_field(
						array(
							'Fiction'         => 'blue',
							'Essays'          => 'gray',
							'Science fiction' => 'purple',
							'Magical realism' => 'pink',
							'Philosophy'      => 'brown',
							'Mystery'         => 'orange',
							'Poetry'          => 'yellow',
							'Memoir'          => 'green',
						)
					),
					'Website' => 'url',
					'Notes'   => 'text',
				),
				'entries' => array(
					array(
						'title'   => 'Ursula K. Le Guin',
						'Country' => 'United States',
						'Born'    => 1929,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Science fiction', 'Essays' ),
						'Website' => 'https://www.ursulakleguin.com/',
						'Notes'   => 'Speculative fiction with anthropology, politics, and language at the center.',
					),
					array(
						'title'   => 'Octavia E. Butler',
						'Country' => 'United States',
						'Born'    => 1947,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Science fiction', 'Fiction' ),
						'Website' => '',
						'Notes'   => 'Sharp social speculation across power, kinship, survival, and change.',
					),
					array(
						'title'   => 'Gabriel Garcia Marquez',
						'Country' => 'Colombia',
						'Born'    => 1927,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Magical realism', 'Fiction' ),
						'Website' => '',
						'Notes'   => 'A central voice of the Latin American Boom.',
					),
					array(
						'title'   => 'Toni Morrison',
						'Country' => 'United States',
						'Born'    => 1931,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Fiction', 'Essays' ),
						'Website' => '',
						'Notes'   => 'Novels about memory, inheritance, language, and American history.',
					),
					array(
						'title'   => 'Jane Austen',
						'Country' => 'United Kingdom',
						'Born'    => 1775,
						'Era'     => 'Regency',
						'Genres'  => array( 'Fiction' ),
						'Website' => '',
						'Notes'   => 'Courtship novels sharper than their reputation: money, class, and who gets to choose.',
					),
					array(
						'title'   => 'Virginia Woolf',
						'Country' => 'United Kingdom',
						'Born'    => 1882,
						'Era'     => 'Modernist',
						'Genres'  => array( 'Fiction', 'Essays' ),
						'Website' => '',
						'Notes'   => 'Modernist experiments in consciousness, form, and time.',
					),
					array(
						'title'   => 'Franz Kafka',
						'Country' => 'Czech Republic',
						'Born'    => 1883,
						'Era'     => 'Modernist',
						'Genres'  => array( 'Fiction' ),
						'Website' => '',
						'Notes'   => 'Compressed parables of bureaucracy, guilt, and estrangement.',
					),
					array(
						'title'   => 'Italo Calvino',
						'Country' => 'Italy',
						'Born'    => 1923,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Fiction', 'Essays' ),
						'Website' => '',
						'Notes'   => 'Formal play, fables, cities, readers, and combinatorial structures.',
					),
					array(
						'title'   => 'Jorge Luis Borges',
						'Country' => 'Argentina',
						'Born'    => 1899,
						'Era'     => 'Modernist',
						'Genres'  => array( 'Fiction', 'Essays', 'Poetry' ),
						'Website' => '',
						'Notes'   => 'Libraries, labyrinths, mirrors, false scholarship, and infinities.',
					),
					array(
						'title'   => 'Chinua Achebe',
						'Country' => 'Nigeria',
						'Born'    => 1930,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Fiction', 'Essays' ),
						'Website' => '',
						'Notes'   => 'A foundational novelist of modern African literature.',
					),
					array(
						'title'   => 'Clarice Lispector',
						'Country' => 'Brazil',
						'Born'    => 1920,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Fiction' ),
						'Website' => '',
						'Notes'   => 'Interior pressure, philosophical intensity, and unusual syntax.',
					),
					array(
						'title'   => 'Murasaki Shikibu',
						'Country' => 'Japan',
						'Born'    => 973,
						'Era'     => 'Classical',
						'Genres'  => array( 'Fiction', 'Poetry' ),
						'Website' => '',
						'Notes'   => 'Courtly observation and one of the earliest long-form novels.',
					),
					array(
						'title'   => 'Arthur C. Clarke',
						'Country' => 'United Kingdom',
						'Born'    => 1917,
						'Era'     => 'Golden Age SF',
						'Genres'  => array( 'Science fiction', 'Essays' ),
						'Website' => '',
						'Notes'   => 'Big engineering, cosmic timescales, and first-contact wonder.',
					),
					array(
						'title'   => 'Mary Shelley',
						'Country' => 'United Kingdom',
						'Born'    => 1797,
						'Era'     => 'Classical',
						'Genres'  => array( 'Fiction', 'Science fiction' ),
						'Website' => '',
						'Notes'   => 'Gothic invention and one of science fiction’s origin points.',
					),
					array(
						'title'   => 'N. K. Jemisin',
						'Country' => 'United States',
						'Born'    => 1972,
						'Era'     => 'Contemporary',
						'Genres'  => array( 'Science fiction', 'Fiction' ),
						'Website' => 'https://nkjemisin.com/',
						'Notes'   => 'Epic speculative fiction about systems, trauma, and survival.',
					),
					array(
						'title'   => 'Kazuo Ishiguro',
						'Country' => 'United Kingdom',
						'Born'    => 1954,
						'Era'     => 'Contemporary',
						'Genres'  => array( 'Fiction', 'Science fiction' ),
						'Website' => '',
						'Notes'   => 'Memory, restraint, duty, and unreliable self-knowledge.',
					),
					array(
						'title'   => 'Umberto Eco',
						'Country' => 'Italy',
						'Born'    => 1932,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Fiction', 'Essays', 'Mystery' ),
						'Website' => '',
						'Notes'   => 'Semiotics, medieval history, conspiracy, and literary games.',
					),
					array(
						'title'   => 'Roberto Bolano',
						'Country' => 'Chile',
						'Born'    => 1953,
						'Era'     => 'Contemporary',
						'Genres'  => array( 'Fiction', 'Poetry' ),
						'Website' => '',
						'Notes'   => 'Writers, detectives, exile, violence, and literary obsession.',
					),
					array(
						'title'   => 'Han Kang',
						'Country' => 'South Korea',
						'Born'    => 1970,
						'Era'     => 'Contemporary',
						'Genres'  => array( 'Fiction' ),
						'Website' => '',
						'Notes'   => 'Spare, unsettling fiction about bodies, refusal, and violence.',
					),
					array(
						'title'   => 'Mikhail Bulgakov',
						'Country' => 'Russia',
						'Born'    => 1891,
						'Era'     => 'Modernist',
						'Genres'  => array( 'Fiction' ),
						'Website' => '',
						'Notes'   => 'Satire, fantasy, theatre, and Soviet absurdity.',
					),
					array(
						'title'   => 'Salman Rushdie',
						'Country' => 'United Kingdom',
						'Born'    => 1947,
						'Era'     => 'Postwar',
						'Genres'  => array( 'Fiction', 'Magical realism', 'Essays' ),
						'Website' => '',
						'Notes'   => 'Polyphonic historical fiction and exuberant language.',
					),
					array(
						'title'   => 'Terry Pratchett',
						'Country' => 'United Kingdom',
						'Born'    => 1948,
						'Era'     => 'Contemporary',
						'Genres'  => array( 'Fiction' ),
						'Website' => 'https://www.terrypratchettbooks.com/',
						'Notes'   => 'Discworld satire, comic fantasy, and 41 novels of moral comedy.',
					),
				),
			),
			array(
				'title'   => 'Publishers',
				'slug'    => 'publishers',
				'icon'    => '🏛️',
				'fields'  => array(
					'Country' => 'text',
					'Founded' => 'number',
					'Focus'   => $this->multiselect_field(
						array(
							'Literary fiction' => 'blue',
							'Classics'         => 'purple',
							'Speculative'      => 'pink',
							'Translations'     => 'green',
							'Academic'         => 'brown',
							'Paperbacks'       => 'orange',
							'Poetry'           => 'yellow',
							'Nonfiction'       => 'gray',
						)
					),
					'Website' => 'url',
					'Notes'   => 'text',
				),
				'entries' => array(
					array(
						'title'   => 'Penguin Classics',
						'Country' => 'United Kingdom',
						'Founded' => 1946,
						'Focus'   => array( 'Classics', 'Paperbacks' ),
						'Website' => 'https://www.penguin.co.uk/',
						'Notes'   => 'Canonical paperback editions and broad classroom reach.',
					),
					array(
						'title'   => 'Vintage',
						'Country' => 'United States',
						'Founded' => 1954,
						'Focus'   => array( 'Literary fiction', 'Paperbacks' ),
						'Website' => 'https://www.penguinrandomhouse.com/',
						'Notes'   => 'Backlist-friendly literary paperback imprint.',
					),
					array(
						'title'   => 'Faber and Faber',
						'Country' => 'United Kingdom',
						'Founded' => 1929,
						'Focus'   => array( 'Literary fiction', 'Poetry' ),
						'Website' => 'https://www.faber.co.uk/',
						'Notes'   => 'Poetry, drama, and literary fiction with a strong design lineage.',
					),
					array(
						'title'   => 'Farrar Straus and Giroux',
						'Country' => 'United States',
						'Founded' => 1946,
						'Focus'   => array( 'Literary fiction', 'Translations' ),
						'Website' => 'https://us.macmillan.com/fsg/',
						'Notes'   => 'Literary fiction, criticism, and international authors.',
					),
					array(
						'title'   => 'Gollancz',
						'Country' => 'United Kingdom',
						'Founded' => 1927,
						'Focus'   => array( 'Speculative', 'Paperbacks' ),
						'Website' => 'https://www.gollancz.co.uk/',
						'Notes'   => 'Science fiction and fantasy with a deep genre backlist.',
					),
					array(
						'title'   => 'New Directions',
						'Country' => 'United States',
						'Founded' => 1936,
						'Focus'   => array( 'Translations', 'Literary fiction', 'Poetry' ),
						'Website' => 'https://www.ndbooks.com/',
						'Notes'   => 'International modernism, poetry, and experimental literature.',
					),
					array(
						'title'   => 'Minotauro',
						'Country' => 'Spain',
						'Founded' => 1955,
						'Focus'   => array( 'Speculative', 'Translations' ),
						'Website' => '',
						'Notes'   => 'Spanish-language speculative catalog and genre classics.',
					),
					array(
						'title'   => 'Everyman Library',
						'Country' => 'United Kingdom',
						'Founded' => 1906,
						'Focus'   => array( 'Classics' ),
						'Website' => 'https://www.everymanslibrary.co.uk/',
						'Notes'   => 'Durable editions for classics and modern classics.',
					),
					array(
						'title'   => 'Orbit',
						'Country' => 'United Kingdom',
						'Founded' => 1974,
						'Focus'   => array( 'Speculative' ),
						'Website' => 'https://www.orbitbooks.net/',
						'Notes'   => 'Science fiction and fantasy frontlist and backlist.',
					),
					array(
						'title'   => 'Seagull Books',
						'Country' => 'India',
						'Founded' => 1982,
						'Focus'   => array( 'Translations', 'Academic' ),
						'Website' => 'https://www.seagullbooks.org/',
						'Notes'   => 'Translations, theory, theatre, and humanities-oriented publishing.',
					),
					array(
						'title'   => 'Simon and Schuster',
						'Country' => 'United States',
						'Founded' => 1924,
						'Focus'   => array( 'Nonfiction', 'Paperbacks' ),
						'Website' => 'https://www.simonandschuster.com/',
						'Notes'   => 'A big trade house with a long shelf of memoirs and biographies.',
					),
					array(
						'title'   => 'Spiegel and Grau',
						'Country' => 'United States',
						'Founded' => 2005,
						'Focus'   => array( 'Nonfiction' ),
						'Website' => 'https://www.spiegelandgrau.com/',
						'Notes'   => 'A small, selective list of memoir and narrative nonfiction.',
					),
				),
			),
			array(
				'title'   => 'Books',
				'slug'    => 'books',
				'icon'    => '📚',
				'cover'   => CORTEXT_PATH . 'seed-assets/covers/collection-books.jpg',
				'fields'  => array(
					'Year'   => 'number',
					'Genre'  => $this->select_field(
						array(
							'Novel'           => 'blue',
							'Short stories'   => 'purple',
							'Science fiction' => 'pink',
							'Fantasy'         => 'orange',
							'Essays'          => 'gray',
							'Classic'         => 'brown',
							'Mystery'         => 'green',
							'Memoir'          => 'yellow',
						)
					),
					'Pages'  => 'number',
					'Status' => $this->select_field(
						array(
							'Unread'    => 'gray',
							'Reading'   => 'yellow',
							'Finished'  => 'green',
							'Reference' => 'blue',
							'Wishlist'  => 'pink',
						)
					),
					'Rating' => 'number',
					'Read?'  => 'checkbox',
					'Notes'  => 'text',
				),
				'entries' => array(
					array(
						'title'  => 'The Left Hand of Darkness',
						'Year'   => 1969,
						'Genre'  => 'Science fiction',
						'Pages'  => 304,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Winter, kinship, diplomacy, and gender as worldbuilding.',
					),
					array(
						'title'  => 'The Dispossessed',
						'Year'   => 1974,
						'Genre'  => 'Science fiction',
						'Pages'  => 387,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'A political thought experiment that still reads as character work.',
					),
					array(
						'title'  => 'A Wizard of Earthsea',
						'Year'   => 1968,
						'Genre'  => 'Fantasy',
						'Pages'  => 205,
						'Status' => 'Reference',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Compact mythic structure and naming as power.',
					),
					array(
						'title'  => 'Kindred',
						'Year'   => 1979,
						'Genre'  => 'Science fiction',
						'Pages'  => 288,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Time travel stripped down to historical consequence.',
					),
					array(
						'title'  => 'Parable of the Sower',
						'Year'   => 1993,
						'Genre'  => 'Science fiction',
						'Pages'  => 345,
						'Status' => 'Reading',
						'Rating' => 5,
						'Read?'  => false,
						'Notes'  => 'Near-future collapse, community, and a portable belief system.',
					),
					array(
						'title'  => 'Dawn',
						'Year'   => 1987,
						'Genre'  => 'Science fiction',
						'Pages'  => 248,
						'Status' => 'Wishlist',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'First Xenogenesis volume for the next Butler pass.',
					),
					array(
						'title'  => 'One Hundred Years of Solitude',
						'Year'   => 1967,
						'Genre'  => 'Novel',
						'Pages'  => 417,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Family history as weather system and myth.',
					),
					array(
						'title'  => 'Love in the Time of Cholera',
						'Year'   => 1985,
						'Genre'  => 'Novel',
						'Pages'  => 348,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Queued for the Latin American shelf.',
					),
					array(
						'title'  => 'Beloved',
						'Year'   => 1987,
						'Genre'  => 'Novel',
						'Pages'  => 324,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'A ghost story about historical memory and motherhood.',
					),
					array(
						'title'  => 'Song of Solomon',
						'Year'   => 1977,
						'Genre'  => 'Novel',
						'Pages'  => 337,
						'Status' => 'Reading',
						'Rating' => 4,
						'Read?'  => false,
						'Notes'  => 'Family myth, flight, and inheritance.',
					),
					array(
						'title'  => 'Mrs Dalloway',
						'Year'   => 1925,
						'Genre'  => 'Novel',
						'Pages'  => 194,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'One-day structure, social surfaces, interior pressure.',
					),
					array(
						'title'  => 'To the Lighthouse',
						'Year'   => 1927,
						'Genre'  => 'Novel',
						'Pages'  => 209,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Paired with the modernist reading notes page.',
					),
					array(
						'title'  => 'Sense and Sensibility',
						'Year'   => 1811,
						'Genre'  => 'Classic',
						'Pages'  => 409,
						'Status' => 'Wishlist',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Two sisters, two temperaments, one shrinking inheritance.',
					),
					array(
						'title'  => 'Pride and Prejudice',
						'Year'   => 1813,
						'Genre'  => 'Classic',
						'Pages'  => 480,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'First impressions, revised. The opening line still earns its fame.',
					),
					array(
						'title'  => 'Mansfield Park',
						'Year'   => 1814,
						'Genre'  => 'Classic',
						'Pages'  => 507,
						'Status' => 'Finished',
						'Rating' => 3,
						'Read?'  => true,
						'Notes'  => 'The quietest heroine, the loudest house.',
					),
					array(
						'title'  => 'Emma',
						'Year'   => 1815,
						'Genre'  => 'Classic',
						'Pages'  => 474,
						'Status' => 'Reading',
						'Rating' => 4,
						'Read?'  => false,
						'Notes'  => 'A matchmaker who gets everyone wrong, herself included.',
					),
					array(
						'title'  => 'Northanger Abbey',
						'Year'   => 1817,
						'Genre'  => 'Classic',
						'Pages'  => 251,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'A gothic parody that teases its own readers.',
					),
					array(
						'title'  => 'Persuasion',
						'Year'   => 1817,
						'Genre'  => 'Classic',
						'Pages'  => 249,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Second chances, eight years late. The letter chapter.',
					),
					array(
						'title'  => 'The Trial',
						'Year'   => 1925,
						'Genre'  => 'Classic',
						'Pages'  => 255,
						'Status' => 'Finished',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Bureaucratic nightmare as dream logic.',
					),
					array(
						'title'  => 'The Castle',
						'Year'   => 1926,
						'Genre'  => 'Classic',
						'Pages'  => 352,
						'Status' => 'Wishlist',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Useful comparison for institutional mazes.',
					),
					array(
						'title'  => 'Invisible Cities',
						'Year'   => 1972,
						'Genre'  => 'Novel',
						'Pages'  => 165,
						'Status' => 'Reference',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Modular city descriptions that double as a writing prompt engine.',
					),
					array(
						'title'  => 'If on a winter night a traveler',
						'Year'   => 1979,
						'Genre'  => 'Novel',
						'Pages'  => 260,
						'Status' => 'Finished',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Reader as protagonist, structure as plot.',
					),
					array(
						'title'  => 'Ficciones',
						'Year'   => 1944,
						'Genre'  => 'Short stories',
						'Pages'  => 174,
						'Status' => 'Reference',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Tiny machines for infinity, scholarship, and doubt.',
					),
					array(
						'title'  => 'Labyrinths',
						'Year'   => 1962,
						'Genre'  => 'Short stories',
						'Pages'  => 256,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'A portable Borges shelf in one book.',
					),
					array(
						'title'  => 'Things Fall Apart',
						'Year'   => 1958,
						'Genre'  => 'Novel',
						'Pages'  => 209,
						'Status' => 'Finished',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Concise historical fracture and social texture.',
					),
					array(
						'title'  => 'No Longer at Ease',
						'Year'   => 1960,
						'Genre'  => 'Novel',
						'Pages'  => 208,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Follow-up for the Achebe sequence.',
					),
					array(
						'title'  => 'The Passion According to G.H.',
						'Year'   => 1964,
						'Genre'  => 'Novel',
						'Pages'  => 191,
						'Status' => 'Reading',
						'Rating' => 4,
						'Read?'  => false,
						'Notes'  => 'Interior monologue under extreme philosophical pressure.',
					),
					array(
						'title'  => 'The Hour of the Star',
						'Year'   => 1977,
						'Genre'  => 'Novel',
						'Pages'  => 96,
						'Status' => 'Finished',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Short, strange, and formally direct.',
					),
					array(
						'title'  => 'The Tale of Genji',
						'Year'   => 1021,
						'Genre'  => 'Classic',
						'Pages'  => 1216,
						'Status' => 'Reference',
						'Rating' => 5,
						'Read?'  => false,
						'Notes'  => 'Long-haul classic with courtly relationships and seasonal detail.',
					),
					array(
						'title'  => 'Childhoods End',
						'Year'   => 1953,
						'Genre'  => 'Science fiction',
						'Pages'  => 224,
						'Status' => 'Finished',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Cosmic perspective and ambiguous utopia.',
					),
					array(
						'title'  => 'Rendezvous with Rama',
						'Year'   => 1973,
						'Genre'  => 'Science fiction',
						'Pages'  => 256,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Big-object exploration for the hard SF shelf.',
					),
					array(
						'title'  => 'Frankenstein',
						'Year'   => 1818,
						'Genre'  => 'Classic',
						'Pages'  => 280,
						'Status' => 'Reference',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Creation, responsibility, and early speculative form.',
					),
					array(
						'title'  => 'The Last Man',
						'Year'   => 1826,
						'Genre'  => 'Science fiction',
						'Pages'  => 470,
						'Status' => 'Wishlist',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Apocalypse before the modern genre vocabulary.',
					),
					array(
						'title'  => 'The Fifth Season',
						'Year'   => 2015,
						'Genre'  => 'Fantasy',
						'Pages'  => 512,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Geology, empire, grief, and structural experimentation.',
					),
					array(
						'title'  => 'The Obelisk Gate',
						'Year'   => 2016,
						'Genre'  => 'Fantasy',
						'Pages'  => 410,
						'Status' => 'Reading',
						'Rating' => 4,
						'Read?'  => false,
						'Notes'  => 'Second Broken Earth volume.',
					),
					array(
						'title'  => 'Never Let Me Go',
						'Year'   => 2005,
						'Genre'  => 'Science fiction',
						'Pages'  => 288,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Quiet speculative premise, devastating restraint.',
					),
					array(
						'title'  => 'Klara and the Sun',
						'Year'   => 2021,
						'Genre'  => 'Science fiction',
						'Pages'  => 303,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'AI-adjacent reading for voice and innocence.',
					),
					array(
						'title'  => 'The Name of the Rose',
						'Year'   => 1980,
						'Genre'  => 'Mystery',
						'Pages'  => 512,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Medieval mystery with semiotics hiding in plain sight.',
					),
					array(
						'title'  => 'Foucaults Pendulum',
						'Year'   => 1988,
						'Genre'  => 'Novel',
						'Pages'  => 641,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Conspiracy and interpretation overload.',
					),
					array(
						'title'  => 'The Savage Detectives',
						'Year'   => 1998,
						'Genre'  => 'Novel',
						'Pages'  => 648,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'A chorus of literary drift and obsession.',
					),
					array(
						'title'  => '2666',
						'Year'   => 2004,
						'Genre'  => 'Novel',
						'Pages'  => 898,
						'Status' => 'Wishlist',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Large-form project for later.',
					),
					array(
						'title'  => 'The Vegetarian',
						'Year'   => 2007,
						'Genre'  => 'Novel',
						'Pages'  => 188,
						'Status' => 'Finished',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Refusal as rupture through three perspectives.',
					),
					array(
						'title'  => 'Human Acts',
						'Year'   => 2014,
						'Genre'  => 'Novel',
						'Pages'  => 218,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Historical violence and witness.',
					),
					array(
						'title'  => 'The Master and Margarita',
						'Year'   => 1967,
						'Genre'  => 'Novel',
						'Pages'  => 384,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Satan, satire, theatre, and Moscow absurdity.',
					),
					array(
						'title'  => 'Heart of a Dog',
						'Year'   => 1925,
						'Genre'  => 'Novel',
						'Pages'  => 128,
						'Status' => 'Unread',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Satirical companion to the larger Bulgakov shelf.',
					),
					array(
						'title'  => 'Midnights Children',
						'Year'   => 1981,
						'Genre'  => 'Novel',
						'Pages'  => 647,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'National history, family history, and exuberant narration.',
					),
					array(
						'title'  => 'The Satanic Verses',
						'Year'   => 1988,
						'Genre'  => 'Novel',
						'Pages'  => 561,
						'Status' => 'Wishlist',
						'Rating' => 0,
						'Read?'  => false,
						'Notes'  => 'Queued as a later Rushdie comparison point.',
					),
					array(
						'title'  => 'The Colour of Magic',
						'Year'   => 1983,
						'Genre'  => 'Fantasy',
						'Pages'  => 285,
						'Status' => 'Finished',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Discworld book one. Rincewind, the Luggage, and a tourist named Twoflower.',
					),
					array(
						'title'  => 'Mort',
						'Year'   => 1987,
						'Genre'  => 'Fantasy',
						'Pages'  => 272,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Death takes an apprentice; the series finds its emotional gear.',
					),
					array(
						'title'  => 'Guards! Guards!',
						'Year'   => 1989,
						'Genre'  => 'Fantasy',
						'Pages'  => 318,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Ankh-Morpork city watch debut. Vimes, Carrot, and a dragon problem.',
					),
					array(
						'title'  => 'Small Gods',
						'Year'   => 1992,
						'Genre'  => 'Fantasy',
						'Pages'  => 380,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Theology, belief, and one tortoise who used to be a god.',
					),
					array(
						'title'  => 'Hogfather',
						'Year'   => 1996,
						'Genre'  => 'Fantasy',
						'Pages'  => 354,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Discworld Hogswatch night. Death, belief, and the auditors.',
					),
					array(
						'title'  => 'Going Postal',
						'Year'   => 2004,
						'Genre'  => 'Fantasy',
						'Pages'  => 384,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Moist von Lipwig, post offices, golems, and city infrastructure.',
					),
					array(
						'title'  => 'The Beautiful Ones',
						'Year'   => 2019,
						'Genre'  => 'Memoir',
						'Pages'  => 288,
						'Status' => 'Finished',
						'Rating' => 4,
						'Read?'  => true,
						'Notes'  => 'Handwritten pages, family photographs, and the opening of a memoir he never got to finish.',
					),
					array(
						'title'  => 'Miles: The Autobiography',
						'Year'   => 1989,
						'Genre'  => 'Memoir',
						'Pages'  => 448,
						'Status' => 'Finished',
						'Rating' => 5,
						'Read?'  => true,
						'Notes'  => 'Bebop to fusion in his own blunt voice, written with Quincy Troupe.',
					),
				),
			),
		);
	}

	/**
	 * Returns the music collection specs.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	private function music_collections(): array {
		return array(
			array(
				'title'   => 'Musicians',
				'slug'    => 'musicians',
				'icon'    => '🎤',
				'fields'  => array(
					'Country'      => 'text',
					'Active since' => 'number',
					'Genres'       => $this->multiselect_field(
						array(
							'Art pop'      => 'pink',
							'Electronic'   => 'purple',
							'Jazz'         => 'yellow',
							'Soul'         => 'orange',
							'Rock'         => 'blue',
							'Hip hop'      => 'green',
							'Ambient'      => 'gray',
							'Experimental' => 'red',
						)
					),
					'Website'      => 'url',
					'Notes'        => 'text',
					'Photos'       => 'files',
				),
				'entries' => array(
					array(
						'title'        => 'Björk',
						'Country'      => 'Iceland',
						'Active since' => 1977,
						'Genres'       => array( 'Art pop', 'Electronic', 'Experimental' ),
						'Website'      => 'https://bjork.com/',
						'Notes'        => 'Voice, technology, strings, beats, and ecological scale.',
					),
					array(
						'title'        => 'David Bowie',
						'Country'      => 'United Kingdom',
						'Active since' => 1962,
						'Genres'       => array( 'Rock', 'Art pop', 'Electronic' ),
						'Website'      => 'https://www.davidbowie.com/',
						'Notes'        => 'Personas, reinvention, pop form, and studio curiosity.',
					),
					array(
						'title'        => 'Joni Mitchell',
						'Country'      => 'Canada',
						'Active since' => 1964,
						'Genres'       => array( 'Jazz', 'Rock' ),
						'Website'      => 'https://jonimitchell.com/',
						'Notes'        => 'Open tunings, painterly lyrics, and jazz harmony.',
					),
					array(
						'title'        => 'Miles Davis',
						'Country'      => 'United States',
						'Active since' => 1944,
						'Genres'       => array( 'Jazz', 'Experimental' ),
						'Website'      => '',
						'Notes'        => 'A long chain of jazz pivots, scenes, and collaborators.',
					),
					array(
						'title'        => 'Nina Simone',
						'Country'      => 'United States',
						'Active since' => 1954,
						'Genres'       => array( 'Soul', 'Jazz' ),
						'Website'      => '',
						'Notes'        => 'Classical touch, protest music, and direct emotional force.',
					),
					array(
						'title'        => 'Radiohead',
						'Country'      => 'United Kingdom',
						'Active since' => 1985,
						'Genres'       => array( 'Rock', 'Electronic', 'Experimental' ),
						'Website'      => 'https://www.radiohead.com/',
						'Notes'        => 'Band-as-lab for guitar music, electronics, and unease.',
					),
					array(
						'title'        => 'Kendrick Lamar',
						'Country'      => 'United States',
						'Active since' => 2003,
						'Genres'       => array( 'Hip hop', 'Jazz' ),
						'Website'      => 'https://oklama.com/',
						'Notes'        => 'Narrative records with dense writing and formal ambition.',
					),
					array(
						'title'        => 'Kate Bush',
						'Country'      => 'United Kingdom',
						'Active since' => 1975,
						'Genres'       => array( 'Art pop', 'Experimental' ),
						'Website'      => 'https://www.katebush.com/',
						'Notes'        => 'Story-song theatricality, production control, and movement.',
					),
					array(
						'title'        => 'Brian Eno',
						'Country'      => 'United Kingdom',
						'Active since' => 1970,
						'Genres'       => array( 'Ambient', 'Electronic', 'Experimental' ),
						'Website'      => 'https://brian-eno.net/',
						'Notes'        => 'Systems, chance, studio method, and ambient music.',
					),
					array(
						'title'        => 'Fela Kuti',
						'Country'      => 'Nigeria',
						'Active since' => 1958,
						'Genres'       => array( 'Jazz', 'Soul' ),
						'Website'      => '',
						'Notes'        => 'Long-form grooves, politics, horns, and Afrobeat architecture.',
					),
					array(
						'title'        => 'Sade',
						'Country'      => 'United Kingdom',
						'Active since' => 1982,
						'Genres'       => array( 'Soul', 'Jazz' ),
						'Website'      => 'https://www.sade.com/',
						'Notes'        => 'Quiet confidence, space, groove, and restraint.',
					),
					array(
						'title'        => 'Aphex Twin',
						'Country'      => 'Ireland',
						'Active since' => 1985,
						'Genres'       => array( 'Electronic', 'Ambient', 'Experimental' ),
						'Website'      => '',
						'Notes'        => 'Melody, abrasion, aliases, and machine rhythm.',
					),
					array(
						'title'        => 'Lauryn Hill',
						'Country'      => 'United States',
						'Active since' => 1988,
						'Genres'       => array( 'Hip hop', 'Soul' ),
						'Website'      => '',
						'Notes'        => 'Rapping, singing, arrangements, and a canonical solo album.',
					),
					array(
						'title'        => 'Talking Heads',
						'Country'      => 'United States',
						'Active since' => 1975,
						'Genres'       => array( 'Rock', 'Art pop', 'Experimental' ),
						'Website'      => '',
						'Notes'        => 'Nervous grooves, art-school minimalism, and funk borrowings.',
					),
					array(
						'title'        => 'A Tribe Called Quest',
						'Country'      => 'United States',
						'Active since' => 1985,
						'Genres'       => array( 'Hip hop', 'Jazz' ),
						'Website'      => '',
						'Notes'        => 'Jazz samples, conversational flow, and group chemistry.',
					),
					array(
						'title'        => 'Portishead',
						'Country'      => 'United Kingdom',
						'Active since' => 1991,
						'Genres'       => array( 'Electronic', 'Experimental' ),
						'Website'      => '',
						'Notes'        => 'Sparse drums, haunted vocals, and noir production.',
					),
					array(
						'title'        => 'Ryuichi Sakamoto',
						'Country'      => 'Japan',
						'Active since' => 1975,
						'Genres'       => array( 'Electronic', 'Ambient', 'Experimental' ),
						'Website'      => 'https://www.sitesakamoto.com/',
						'Notes'        => 'Piano, synthesis, film music, and delicate texture.',
					),
					array(
						'title'        => 'Solange',
						'Country'      => 'United States',
						'Active since' => 2001,
						'Genres'       => array( 'Soul', 'Art pop' ),
						'Website'      => 'https://www.solangemusic.com/',
						'Notes'        => 'R&B minimalism, choreography, and visual-album thinking.',
					),
					array(
						'title'        => 'The Beatles',
						'Country'      => 'United Kingdom',
						'Active since' => 1960,
						'Genres'       => array( 'Rock', 'Art pop' ),
						'Website'      => 'https://www.thebeatles.com/',
						'Notes'        => 'Studio invention, songwriting density, and pop-form leverage.',
					),
					array(
						'title'        => 'Pink Floyd',
						'Country'      => 'United Kingdom',
						'Active since' => 1965,
						'Genres'       => array( 'Rock', 'Experimental', 'Ambient' ),
						'Website'      => 'https://www.pinkfloyd.com/',
						'Notes'        => 'Concept records, long forms, and studio architecture.',
					),
					array(
						'title'        => 'Prince',
						'Country'      => 'United States',
						'Active since' => 1976,
						'Genres'       => array( 'Soul', 'Rock', 'Art pop' ),
						'Website'      => 'https://prince.com/',
						'Notes'        => 'One-person band, Minneapolis funk, and prolific catalog.',
					),
					array(
						'title'        => 'Fall Out Boy',
						'Country'      => 'United States',
						'Active since' => 2001,
						'Genres'       => array( 'Rock' ),
						'Website'      => 'https://falloutboy.com/',
						'Notes'        => 'Pop punk leaning into arena rock; verbose titles and big choruses.',
					),
					array(
						'title'        => 'Los Ángeles Azules',
						'Country'      => 'Mexico',
						'Active since' => 1976,
						'Genres'       => array( 'Soul' ),
						'Website'      => 'https://www.losangelesazules.com.mx/',
						'Notes'        => 'Iztapalapa-born cumbia sonidera with a long catalog and crossover collaborations.',
					),
				),
			),
			array(
				'title'   => 'Labels',
				'slug'    => 'labels',
				'icon'    => '🏷️',
				'fields'  => array(
					'Country' => 'text',
					'Founded' => 'number',
					'Focus'   => $this->multiselect_field(
						array(
							'Major'        => 'gray',
							'Independent'  => 'green',
							'Electronic'   => 'purple',
							'Jazz'         => 'yellow',
							'Hip hop'      => 'orange',
							'Experimental' => 'red',
							'Catalog'      => 'blue',
						)
					),
					'Website' => 'url',
					'Notes'   => 'text',
				),
				'entries' => array(
					array(
						'title'   => 'One Little Independent',
						'Country' => 'United Kingdom',
						'Founded' => 1985,
						'Focus'   => array( 'Independent', 'Experimental' ),
						'Website' => 'https://www.olirecords.com/',
						'Notes'   => 'Long-running independent home for adventurous pop.',
					),
					array(
						'title'   => 'RCA',
						'Country' => 'United States',
						'Founded' => 1901,
						'Focus'   => array( 'Major', 'Catalog' ),
						'Website' => 'https://www.rcarecords.com/',
						'Notes'   => 'Large catalog and major-label infrastructure.',
					),
					array(
						'title'   => 'Asylum',
						'Country' => 'United States',
						'Founded' => 1971,
						'Focus'   => array( 'Major', 'Catalog' ),
						'Website' => '',
						'Notes'   => 'Singer-songwriter era catalog.',
					),
					array(
						'title'   => 'Columbia',
						'Country' => 'United States',
						'Founded' => 1889,
						'Focus'   => array( 'Major', 'Jazz', 'Catalog' ),
						'Website' => 'https://www.columbiarecords.com/',
						'Notes'   => 'Deep major-label catalog across jazz, rock, pop, and hip hop.',
					),
					array(
						'title'   => 'Island',
						'Country' => 'Jamaica',
						'Founded' => 1959,
						'Focus'   => array( 'Major', 'Catalog' ),
						'Website' => 'https://www.islandrecords.com/',
						'Notes'   => 'Reggae roots, rock, pop, and global catalog.',
					),
					array(
						'title'   => 'XL Recordings',
						'Country' => 'United Kingdom',
						'Founded' => 1989,
						'Focus'   => array( 'Independent', 'Electronic', 'Hip hop' ),
						'Website' => 'https://xlrecordings.com/',
						'Notes'   => 'Independent label with electronic, pop, and experimental reach.',
					),
					array(
						'title'   => 'Warp',
						'Country' => 'United Kingdom',
						'Founded' => 1989,
						'Focus'   => array( 'Independent', 'Electronic', 'Experimental' ),
						'Website' => 'https://warp.net/',
						'Notes'   => 'Electronic, IDM, and experimental catalog.',
					),
					array(
						'title'   => 'Paisley Park',
						'Country' => 'United States',
						'Founded' => 1985,
						'Focus'   => array( 'Independent', 'Catalog' ),
						'Website' => '',
						'Notes'   => 'Artist-led imprint and production world.',
					),
					array(
						'title'   => 'Motown',
						'Country' => 'United States',
						'Founded' => 1959,
						'Focus'   => array( 'Major', 'Catalog' ),
						'Website' => 'https://www.motownrecords.com/',
						'Notes'   => 'Soul, pop craft, and one of the great catalog identities.',
					),
					array(
						'title'   => 'Top Dawg Entertainment',
						'Country' => 'United States',
						'Founded' => 2004,
						'Focus'   => array( 'Independent', 'Hip hop' ),
						'Website' => 'https://www.txdxe.com/',
						'Notes'   => 'West Coast hip hop label and artist development hub.',
					),
					array(
						'title'   => 'EMI',
						'Country' => 'United Kingdom',
						'Founded' => 1931,
						'Focus'   => array( 'Major', 'Catalog' ),
						'Website' => '',
						'Notes'   => 'Long-running major-label catalog across pop, rock, and experimental records.',
					),
					array(
						'title'   => 'Epic',
						'Country' => 'United States',
						'Founded' => 1953,
						'Focus'   => array( 'Major', 'Catalog' ),
						'Website' => '',
						'Notes'   => 'Major-label imprint with pop, soul, and rock catalogs.',
					),
					array(
						'title'   => 'Sire',
						'Country' => 'United States',
						'Founded' => 1966,
						'Focus'   => array( 'Independent', 'Catalog' ),
						'Website' => '',
						'Notes'   => 'New wave, punk, and alternative catalog identity.',
					),
					array(
						'title'   => 'Jive',
						'Country' => 'United Kingdom',
						'Founded' => 1977,
						'Focus'   => array( 'Hip hop', 'Catalog' ),
						'Website' => '',
						'Notes'   => 'Hip hop, R&B, and pop catalog imprint.',
					),
					array(
						'title'   => 'Milan',
						'Country' => 'France',
						'Founded' => 1978,
						'Focus'   => array( 'Independent', 'Catalog', 'Experimental' ),
						'Website' => 'https://milanrecords.com/',
						'Notes'   => 'Film music, soundtracks, and international catalog.',
					),
					array(
						'title'   => 'Apple Records',
						'Country' => 'United Kingdom',
						'Founded' => 1968,
						'Focus'   => array( 'Major', 'Catalog' ),
						'Website' => 'https://www.applerecords.com/',
						'Notes'   => 'Beatles-founded label and one of the great pop catalogs.',
					),
					array(
						'title'   => 'Harvest',
						'Country' => 'United Kingdom',
						'Founded' => 1969,
						'Focus'   => array( 'Catalog', 'Experimental' ),
						'Website' => '',
						'Notes'   => 'EMI imprint home to Pink Floyd and progressive rock.',
					),
					array(
						'title'   => 'Warner Bros. Records',
						'Country' => 'United States',
						'Founded' => 1958,
						'Focus'   => array( 'Major', 'Catalog' ),
						'Website' => '',
						'Notes'   => 'Major-label home for Prince, R&B, and rock catalogs.',
					),
					array(
						'title'   => 'Fueled by Ramen',
						'Country' => 'United States',
						'Founded' => 1996,
						'Focus'   => array( 'Independent', 'Catalog' ),
						'Website' => 'https://fueledbyramen.com/',
						'Notes'   => 'Pop punk and emo home; Fall Out Boy, Paramore, twenty one pilots.',
					),
					array(
						'title'   => 'Disa',
						'Country' => 'Mexico',
						'Founded' => 1969,
						'Focus'   => array( 'Independent', 'Catalog' ),
						'Website' => '',
						'Notes'   => 'Monterrey-based label central to grupera, norteño, and cumbia catalogs.',
					),
				),
			),
			array(
				'title'   => 'Albums',
				'slug'    => 'albums',
				'icon'    => '💿',
				'fields'  => array(
					'Year'      => 'number',
					'Genre'     => $this->select_field(
						array(
							'Art pop'      => 'pink',
							'Electronic'   => 'purple',
							'Jazz'         => 'yellow',
							'Soul'         => 'orange',
							'Rock'         => 'blue',
							'Hip hop'      => 'green',
							'Ambient'      => 'gray',
							'Experimental' => 'red',
						)
					),
					'Format'    => $this->select_field(
						array(
							'LP'       => 'blue',
							'CD'       => 'gray',
							'Digital'  => 'green',
							'Cassette' => 'orange',
						)
					),
					'Length'    => 'number',
					'Favorite?' => 'checkbox',
					'Notes'     => 'text',
				),
				'entries' => array(
					array(
						'title'     => 'Homogenic',
						'Year'      => 1997,
						'Genre'     => 'Electronic',
						'Format'    => 'LP',
						'Length'    => 43,
						'Favorite?' => true,
						'Notes'     => 'String architecture and volcanic beats.',
					),
					array(
						'title'     => 'Vespertine',
						'Year'      => 2001,
						'Genre'     => 'Art pop',
						'Format'    => 'LP',
						'Length'    => 56,
						'Favorite?' => true,
						'Notes'     => 'Microbeats, choir, harp, and winter intimacy.',
					),
					array(
						'title'     => 'Blackstar',
						'Year'      => 2016,
						'Genre'     => 'Art pop',
						'Format'    => 'Digital',
						'Length'    => 41,
						'Favorite?' => true,
						'Notes'     => 'Late style, jazz players, and theatrical finality.',
					),
					array(
						'title'     => 'Low',
						'Year'      => 1977,
						'Genre'     => 'Electronic',
						'Format'    => 'LP',
						'Length'    => 39,
						'Favorite?' => true,
						'Notes'     => 'Songs on one side, instrumentals on the other.',
					),
					array(
						'title'     => 'Blue',
						'Year'      => 1971,
						'Genre'     => 'Rock',
						'Format'    => 'LP',
						'Length'    => 36,
						'Favorite?' => true,
						'Notes'     => 'Direct writing with open-tuned guitar and piano.',
					),
					array(
						'title'     => 'Hejira',
						'Year'      => 1976,
						'Genre'     => 'Jazz',
						'Format'    => 'LP',
						'Length'    => 52,
						'Favorite?' => true,
						'Notes'     => 'Travel, fretless bass, and long melodic lines.',
					),
					array(
						'title'     => 'Kind of Blue',
						'Year'      => 1959,
						'Genre'     => 'Jazz',
						'Format'    => 'LP',
						'Length'    => 45,
						'Favorite?' => true,
						'Notes'     => 'Modal touchstone and ensemble space.',
					),
					array(
						'title'     => 'Bitches Brew',
						'Year'      => 1970,
						'Genre'     => 'Jazz',
						'Format'    => 'LP',
						'Length'    => 94,
						'Favorite?' => false,
						'Notes'     => 'Electric sprawl and studio assemblage.',
					),
					array(
						'title'     => 'Pastel Blues',
						'Year'      => 1965,
						'Genre'     => 'Soul',
						'Format'    => 'LP',
						'Length'    => 36,
						'Favorite?' => true,
						'Notes'     => 'Blues, standards, and a monumental closer.',
					),
					array(
						'title'     => 'Wild Is the Wind',
						'Year'      => 1966,
						'Genre'     => 'Soul',
						'Format'    => 'LP',
						'Length'    => 39,
						'Favorite?' => false,
						'Notes'     => 'Controlled intensity and reinterpretation.',
					),
					array(
						'title'     => 'Kid A',
						'Year'      => 2000,
						'Genre'     => 'Electronic',
						'Format'    => 'CD',
						'Length'    => 50,
						'Favorite?' => true,
						'Notes'     => 'Rock band disappears into texture and dread.',
					),
					array(
						'title'     => 'In Rainbows',
						'Year'      => 2007,
						'Genre'     => 'Rock',
						'Format'    => 'Digital',
						'Length'    => 42,
						'Favorite?' => true,
						'Notes'     => 'Warmest Radiohead record, rhythmically loose.',
					),
					array(
						'title'     => 'To Pimp a Butterfly',
						'Year'      => 2015,
						'Genre'     => 'Hip hop',
						'Format'    => 'Digital',
						'Length'    => 79,
						'Favorite?' => true,
						'Notes'     => 'Jazz, funk, political theater, and layered narration.',
					),
					array(
						'title'     => 'DAMN.',
						'Year'      => 2017,
						'Genre'     => 'Hip hop',
						'Format'    => 'Digital',
						'Length'    => 55,
						'Favorite?' => false,
						'Notes'     => 'Tighter record with mirrored sequencing games.',
					),
					array(
						'title'     => 'Hounds of Love',
						'Year'      => 1985,
						'Genre'     => 'Art pop',
						'Format'    => 'LP',
						'Length'    => 48,
						'Favorite?' => true,
						'Notes'     => 'Pop side plus conceptual suite.',
					),
					array(
						'title'     => 'The Dreaming',
						'Year'      => 1982,
						'Genre'     => 'Experimental',
						'Format'    => 'LP',
						'Length'    => 43,
						'Favorite?' => false,
						'Notes'     => 'Dense, theatrical, and production-heavy.',
					),
					array(
						'title'     => 'Ambient 1: Music for Airports',
						'Year'      => 1978,
						'Genre'     => 'Ambient',
						'Format'    => 'LP',
						'Length'    => 48,
						'Favorite?' => true,
						'Notes'     => 'A system for calm, repetition, and attention.',
					),
					array(
						'title'     => 'Another Green World',
						'Year'      => 1975,
						'Genre'     => 'Experimental',
						'Format'    => 'LP',
						'Length'    => 41,
						'Favorite?' => true,
						'Notes'     => 'Short songs, instrumentals, and studio worlds.',
					),
					array(
						'title'     => 'Zombie',
						'Year'      => 1976,
						'Genre'     => 'Jazz',
						'Format'    => 'LP',
						'Length'    => 25,
						'Favorite?' => true,
						'Notes'     => 'Two long pieces, political charge, relentless band.',
					),
					array(
						'title'     => 'Expensive Shit',
						'Year'      => 1975,
						'Genre'     => 'Jazz',
						'Format'    => 'LP',
						'Length'    => 24,
						'Favorite?' => false,
						'Notes'     => 'Afrobeat groove and satirical bite.',
					),
					array(
						'title'     => 'Diamond Life',
						'Year'      => 1984,
						'Genre'     => 'Soul',
						'Format'    => 'LP',
						'Length'    => 44,
						'Favorite?' => true,
						'Notes'     => 'Cool production, direct songs, and unforced elegance.',
					),
					array(
						'title'     => 'Love Deluxe',
						'Year'      => 1992,
						'Genre'     => 'Soul',
						'Format'    => 'CD',
						'Length'    => 45,
						'Favorite?' => true,
						'Notes'     => 'Spacious, patient, and immaculately paced.',
					),
					array(
						'title'     => 'Selected Ambient Works 85-92',
						'Year'      => 1992,
						'Genre'     => 'Electronic',
						'Format'    => 'LP',
						'Length'    => 74,
						'Favorite?' => true,
						'Notes'     => 'Melodic electronic sketches with a home-tape glow.',
					),
					array(
						'title'     => 'Richard D. James Album',
						'Year'      => 1996,
						'Genre'     => 'Electronic',
						'Format'    => 'CD',
						'Length'    => 33,
						'Favorite?' => false,
						'Notes'     => 'Tiny melodic pieces and hyperactive percussion.',
					),
					array(
						'title'     => 'The Miseducation of Lauryn Hill',
						'Year'      => 1998,
						'Genre'     => 'Hip hop',
						'Format'    => 'CD',
						'Length'    => 77,
						'Favorite?' => true,
						'Notes'     => 'Rap, soul, classroom interludes, and personal reckoning.',
					),
					array(
						'title'     => 'Remain in Light',
						'Year'      => 1980,
						'Genre'     => 'Rock',
						'Format'    => 'LP',
						'Length'    => 40,
						'Favorite?' => true,
						'Notes'     => 'Loops, guitars, ensemble funk, and anxious sermons.',
					),
					array(
						'title'     => 'Speaking in Tongues',
						'Year'      => 1983,
						'Genre'     => 'Rock',
						'Format'    => 'LP',
						'Length'    => 40,
						'Favorite?' => false,
						'Notes'     => 'Lean pop-funk after the maximal experiment.',
					),
					array(
						'title'     => 'The Low End Theory',
						'Year'      => 1991,
						'Genre'     => 'Hip hop',
						'Format'    => 'LP',
						'Length'    => 48,
						'Favorite?' => true,
						'Notes'     => 'Jazz bass, drums, group voices, and negative space.',
					),
					array(
						'title'     => 'Midnight Marauders',
						'Year'      => 1993,
						'Genre'     => 'Hip hop',
						'Format'    => 'LP',
						'Length'    => 51,
						'Favorite?' => true,
						'Notes'     => 'Warm, conversational, and sample-rich.',
					),
					array(
						'title'     => 'Dummy',
						'Year'      => 1994,
						'Genre'     => 'Electronic',
						'Format'    => 'CD',
						'Length'    => 49,
						'Favorite?' => true,
						'Notes'     => 'Trip-hop noir and heavy negative space.',
					),
					array(
						'title'     => 'Third',
						'Year'      => 2008,
						'Genre'     => 'Experimental',
						'Format'    => 'Digital',
						'Length'    => 49,
						'Favorite?' => false,
						'Notes'     => 'Abrasive comeback with less comfort.',
					),
					array(
						'title'     => 'Async',
						'Year'      => 2017,
						'Genre'     => 'Ambient',
						'Format'    => 'Digital',
						'Length'    => 60,
						'Favorite?' => true,
						'Notes'     => 'Piano, fragments, field-like textures, and silence.',
					),
					array(
						'title'     => 'Thousand Knives',
						'Year'      => 1978,
						'Genre'     => 'Electronic',
						'Format'    => 'LP',
						'Length'    => 44,
						'Favorite?' => false,
						'Notes'     => 'Early solo electronic experiments.',
					),
					array(
						'title'     => 'A Seat at the Table',
						'Year'      => 2016,
						'Genre'     => 'Soul',
						'Format'    => 'Digital',
						'Length'    => 52,
						'Favorite?' => true,
						'Notes'     => 'Minimal arrangements and intergenerational conversation.',
					),
					array(
						'title'     => 'When I Get Home',
						'Year'      => 2019,
						'Genre'     => 'Soul',
						'Format'    => 'Digital',
						'Length'    => 39,
						'Favorite?' => false,
						'Notes'     => 'Houston, repetition, circular forms, and visual rhythm.',
					),
					array(
						'title'     => 'Abbey Road',
						'Year'      => 1969,
						'Genre'     => 'Rock',
						'Format'    => 'LP',
						'Length'    => 47,
						'Favorite?' => true,
						'Notes'     => 'Side-two medley and a final statement from a working band.',
					),
					array(
						'title'     => 'Sgt. Peppers Lonely Hearts Club Band',
						'Year'      => 1967,
						'Genre'     => 'Rock',
						'Format'    => 'LP',
						'Length'    => 39,
						'Favorite?' => true,
						'Notes'     => 'Concept-album touchstone and studio-as-instrument record.',
					),
					array(
						'title'     => 'The Dark Side of the Moon',
						'Year'      => 1973,
						'Genre'     => 'Rock',
						'Format'    => 'LP',
						'Length'    => 43,
						'Favorite?' => true,
						'Notes'     => 'Studio fidelity, suite-form pacing, and unbroken segues.',
					),
					array(
						'title'     => 'The Wall',
						'Year'      => 1979,
						'Genre'     => 'Rock',
						'Format'    => 'LP',
						'Length'    => 81,
						'Favorite?' => true,
						'Notes'     => 'Double-album rock opera with theatrical staging.',
					),
					array(
						'title'     => 'Purple Rain',
						'Year'      => 1984,
						'Genre'     => 'Rock',
						'Format'    => 'LP',
						'Length'    => 44,
						'Favorite?' => true,
						'Notes'     => 'Funk-rock, ballads, and a soundtrack-meets-album peak.',
					),
					array(
						'title'     => 'Take This to Your Grave',
						'Year'      => 2003,
						'Genre'     => 'Rock',
						'Format'    => 'CD',
						'Length'    => 39,
						'Favorite?' => false,
						'Notes'     => 'Pop punk debut for Fall Out Boy and Fueled by Ramen.',
					),
					array(
						'title'     => 'From Under the Cork Tree',
						'Year'      => 2005,
						'Genre'     => 'Rock',
						'Format'    => 'CD',
						'Length'    => 48,
						'Favorite?' => true,
						'Notes'     => 'Breakthrough Fall Out Boy record; verbose titles, big choruses.',
					),
					array(
						'title'     => 'Infinity on High',
						'Year'      => 2007,
						'Genre'     => 'Rock',
						'Format'    => 'CD',
						'Length'    => 49,
						'Favorite?' => false,
						'Notes'     => 'Fall Out Boy goes wider; horns, strings, and Babyface production.',
					),
					array(
						'title'     => 'Save Rock and Roll',
						'Year'      => 2013,
						'Genre'     => 'Rock',
						'Format'    => 'Digital',
						'Length'    => 43,
						'Favorite?' => false,
						'Notes'     => 'Fall Out Boy comeback record; pop sheen and arena reach.',
					),
					array(
						'title'     => 'El Listón de tu Pelo',
						'Year'      => 1996,
						'Genre'     => 'Soul',
						'Format'    => 'CD',
						'Length'    => 43,
						'Favorite?' => true,
						'Notes'     => 'Los Ángeles Azules cumbia sonidera classic and crossover entry.',
					),
					array(
						'title'     => 'Cómo te voy a olvidar',
						'Year'      => 1996,
						'Genre'     => 'Soul',
						'Format'    => 'CD',
						'Length'    => 50,
						'Favorite?' => true,
						'Notes'     => 'Title track became one of the most-streamed cumbia records ever.',
					),
					array(
						'title'     => 'De Buenas Raíces',
						'Year'      => 2017,
						'Genre'     => 'Soul',
						'Format'    => 'Digital',
						'Length'    => 56,
						'Favorite?' => false,
						'Notes'     => 'Los Ángeles Azules collaborations album with norteño and pop guests.',
					),
				),
			),
			array(
				'title'   => 'Tracks',
				'slug'    => 'tracks',
				'icon'    => '🎵',
				'fields'  => array(
					'Track #'   => 'number',
					'Duration'  => 'number',
					'Mood'      => $this->select_field(
						array(
							'Bright'     => 'yellow',
							'Nocturnal'  => 'purple',
							'Reflective' => 'blue',
							'Restless'   => 'red',
							'Expansive'  => 'green',
							'Minimal'    => 'gray',
						)
					),
					'Favorite?' => 'checkbox',
					'Notes'     => 'text',
				),
				'entries' => array(
					array(
						'title'     => 'Jóga',
						'Track #'   => 2,
						'Duration'  => 5,
						'Mood'      => 'Expansive',
						'Favorite?' => true,
						'Notes'     => 'String drama and seismic drums.',
					),
					array(
						'title'     => 'Bachelorette',
						'Track #'   => 4,
						'Duration'  => 5,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Storybook intensity and orchestral weight.',
					),
					array(
						'title'     => 'Hidden Place',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Soft choral machinery.',
					),
					array(
						'title'     => 'Pagan Poetry',
						'Track #'   => 5,
						'Duration'  => 5,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Harp, choir, and exposed melody.',
					),
					array(
						'title'     => 'Blackstar',
						'Track #'   => 1,
						'Duration'  => 10,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Long-form suite and late-style signal.',
					),
					array(
						'title'     => 'Lazarus',
						'Track #'   => 3,
						'Duration'  => 6,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Theatrical farewell.',
					),
					array(
						'title'     => 'Speed of Life',
						'Track #'   => 1,
						'Duration'  => 3,
						'Mood'      => 'Bright',
						'Favorite?' => false,
						'Notes'     => 'Instrumental opening statement.',
					),
					array(
						'title'     => 'Warszawa',
						'Track #'   => 6,
						'Duration'  => 6,
						'Mood'      => 'Minimal',
						'Favorite?' => true,
						'Notes'     => 'Wordless gravity.',
					),
					array(
						'title'     => 'Carey',
						'Track #'   => 4,
						'Duration'  => 3,
						'Mood'      => 'Bright',
						'Favorite?' => false,
						'Notes'     => 'Travel song with bounce.',
					),
					array(
						'title'     => 'A Case of You',
						'Track #'   => 9,
						'Duration'  => 4,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Plainspoken precision.',
					),
					array(
						'title'     => 'Coyote',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Road rhythm and elastic bass.',
					),
					array(
						'title'     => 'Amelia',
						'Track #'   => 2,
						'Duration'  => 6,
						'Mood'      => 'Expansive',
						'Favorite?' => true,
						'Notes'     => 'Desert, flight, and abstraction.',
					),
					array(
						'title'     => 'So What',
						'Track #'   => 1,
						'Duration'  => 9,
						'Mood'      => 'Minimal',
						'Favorite?' => true,
						'Notes'     => 'Modal patience.',
					),
					array(
						'title'     => 'Blue in Green',
						'Track #'   => 3,
						'Duration'  => 5,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Small-space lyricism.',
					),
					array(
						'title'     => 'Come Together',
						'Track #'   => 1,
						'Duration'  => 4,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Bass line first, everything else after.',
					),
					array(
						'title'     => 'Here Comes the Sun',
						'Track #'   => 7,
						'Duration'  => 3,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Spring in three minutes.',
					),
					array(
						'title'     => 'Lucy in the Sky with Diamonds',
						'Track #'   => 3,
						'Duration'  => 3,
						'Mood'      => 'Expansive',
						'Favorite?' => false,
						'Notes'     => 'Tape tricks and a floating chorus.',
					),
					array(
						'title'     => 'A Day in the Life',
						'Track #'   => 13,
						'Duration'  => 5,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Two songs stitched by an orchestra.',
					),
					array(
						'title'     => 'Time',
						'Track #'   => 4,
						'Duration'  => 7,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Clocks first, then the slow panic.',
					),
					array(
						'title'     => 'Money',
						'Track #'   => 6,
						'Duration'  => 6,
						'Mood'      => 'Bright',
						'Favorite?' => false,
						'Notes'     => 'Cash register loop in 7/4.',
					),
					array(
						'title'     => 'Another Brick in the Wall, Part 2',
						'Track #'   => 5,
						'Duration'  => 4,
						'Mood'      => 'Restless',
						'Favorite?' => false,
						'Notes'     => 'The school choir everyone remembers.',
					),
					array(
						'title'     => 'Comfortably Numb',
						'Track #'   => 19,
						'Duration'  => 6,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Two guitar solos, one long fade.',
					),
					array(
						'title'     => 'Let\'s Go Crazy',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Sermon intro, then the guitar takes over.',
					),
					array(
						'title'     => 'When Doves Cry',
						'Track #'   => 6,
						'Duration'  => 6,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'No bass line, and it still hits.',
					),
					array(
						'title'     => 'Dead on Arrival',
						'Track #'   => 2,
						'Duration'  => 3,
						'Mood'      => 'Restless',
						'Favorite?' => false,
						'Notes'     => 'Fast, short, and loud.',
					),
					array(
						'title'     => 'Grand Theft Autumn/Where Is Your Boy',
						'Track #'   => 3,
						'Duration'  => 3,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'The one that got them signed.',
					),
					array(
						'title'     => 'Dance, Dance',
						'Track #'   => 3,
						'Duration'  => 3,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Bass-led and built for a crowd.',
					),
					array(
						'title'     => 'Sugar, We\'re Goin Down',
						'Track #'   => 4,
						'Duration'  => 4,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'The long title, the big chorus.',
					),
					array(
						'title'     => 'The Take Over, the Breaks Over',
						'Track #'   => 2,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => false,
						'Notes'     => 'Piano stabs and a stadium chorus.',
					),
					array(
						'title'     => 'This Ain\'t a Scene, It\'s an Arms Race',
						'Track #'   => 3,
						'Duration'  => 4,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Hand claps and a sneer.',
					),
					array(
						'title'     => 'The Phoenix',
						'Track #'   => 1,
						'Duration'  => 4,
						'Mood'      => 'Expansive',
						'Favorite?' => true,
						'Notes'     => 'Strings as a starting gun.',
					),
					array(
						'title'     => 'My Songs Know What You Did in the Dark (Light Em Up)',
						'Track #'   => 2,
						'Duration'  => 3,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Stomp, chant, repeat.',
					),
					array(
						'title'     => 'Pharaohs Dance',
						'Track #'   => 1,
						'Duration'  => 20,
						'Mood'      => 'Restless',
						'Favorite?' => false,
						'Notes'     => 'Edited electric maze.',
					),
					array(
						'title'     => 'Spanish Key',
						'Track #'   => 2,
						'Duration'  => 17,
						'Mood'      => 'Expansive',
						'Favorite?' => false,
						'Notes'     => 'Long electric groove.',
					),
					array(
						'title'     => 'Sinnerman',
						'Track #'   => 9,
						'Duration'  => 10,
						'Mood'      => 'Expansive',
						'Favorite?' => true,
						'Notes'     => 'Relentless build.',
					),
					array(
						'title'     => 'Strange Fruit',
						'Track #'   => 4,
						'Duration'  => 4,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Unflinching interpretation.',
					),
					array(
						'title'     => 'Everything in Its Right Place',
						'Track #'   => 1,
						'Duration'  => 4,
						'Mood'      => 'Minimal',
						'Favorite?' => true,
						'Notes'     => 'Looped voice and keyboard drift.',
					),
					array(
						'title'     => 'Idioteque',
						'Track #'   => 8,
						'Duration'  => 5,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Dance track under alarm.',
					),
					array(
						'title'     => '15 Step',
						'Track #'   => 1,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => false,
						'Notes'     => 'Odd meter with a warm surface.',
					),
					array(
						'title'     => 'Reckoner',
						'Track #'   => 7,
						'Duration'  => 5,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Percussion shimmer and falsetto.',
					),
					array(
						'title'     => 'Wesleys Theory',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Opens the record as theater.',
					),
					array(
						'title'     => 'Alright',
						'Track #'   => 7,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Anthem inside a dense album.',
					),
					array(
						'title'     => 'DNA.',
						'Track #'   => 2,
						'Duration'  => 3,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Compressed force.',
					),
					array(
						'title'     => 'DUCKWORTH.',
						'Track #'   => 14,
						'Duration'  => 4,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Narrative loop closes.',
					),
					array(
						'title'     => 'Running Up That Hill',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Expansive',
						'Favorite?' => true,
						'Notes'     => 'Pop as myth.',
					),
					array(
						'title'     => 'Cloudbusting',
						'Track #'   => 5,
						'Duration'  => 5,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Strings and memory machine.',
					),
					array(
						'title'     => 'Suspended in Gaffa',
						'Track #'   => 6,
						'Duration'  => 4,
						'Mood'      => 'Restless',
						'Favorite?' => false,
						'Notes'     => 'Theatrical rhythm and hooks.',
					),
					array(
						'title'     => 'Sat in Your Lap',
						'Track #'   => 1,
						'Duration'  => 4,
						'Mood'      => 'Restless',
						'Favorite?' => false,
						'Notes'     => 'Percussive and angular.',
					),
					array(
						'title'     => '1/1',
						'Track #'   => 1,
						'Duration'  => 17,
						'Mood'      => 'Minimal',
						'Favorite?' => true,
						'Notes'     => 'Slow generative drift.',
					),
					array(
						'title'     => '2/1',
						'Track #'   => 2,
						'Duration'  => 9,
						'Mood'      => 'Minimal',
						'Favorite?' => false,
						'Notes'     => 'Small cells in rotation.',
					),
					array(
						'title'     => 'St. Elmos Fire',
						'Track #'   => 3,
						'Duration'  => 3,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Compact song with glowing guitar.',
					),
					array(
						'title'     => 'The Big Ship',
						'Track #'   => 6,
						'Duration'  => 3,
						'Mood'      => 'Expansive',
						'Favorite?' => true,
						'Notes'     => 'Simple progression, huge emotional lift.',
					),
					array(
						'title'     => 'Zombie',
						'Track #'   => 1,
						'Duration'  => 12,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Political groove with force.',
					),
					array(
						'title'     => 'Mister Follow Follow',
						'Track #'   => 2,
						'Duration'  => 12,
						'Mood'      => 'Restless',
						'Favorite?' => false,
						'Notes'     => 'Call and response momentum.',
					),
					array(
						'title'     => 'Smooth Operator',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Sleek and controlled.',
					),
					array(
						'title'     => 'Your Love Is King',
						'Track #'   => 2,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => false,
						'Notes'     => 'Soft saxophone frame.',
					),
					array(
						'title'     => 'No Ordinary Love',
						'Track #'   => 1,
						'Duration'  => 7,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Slow burn and open space.',
					),
					array(
						'title'     => 'Cherish the Day',
						'Track #'   => 7,
						'Duration'  => 6,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Minimal movement, maximum patience.',
					),
					array(
						'title'     => 'Xtal',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Dreamlike opener.',
					),
					array(
						'title'     => 'Ageispolis',
						'Track #'   => 2,
						'Duration'  => 5,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Melodic and weightless.',
					),
					array(
						'title'     => '4',
						'Track #'   => 1,
						'Duration'  => 4,
						'Mood'      => 'Restless',
						'Favorite?' => false,
						'Notes'     => 'Hyperactive miniature.',
					),
					array(
						'title'     => 'Girl/Boy Song',
						'Track #'   => 4,
						'Duration'  => 5,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Strings and drum edits.',
					),
					array(
						'title'     => 'Doo Wop',
						'Track #'   => 5,
						'Duration'  => 5,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Pop clarity and classroom frame.',
					),
					array(
						'title'     => 'Ex-Factor',
						'Track #'   => 2,
						'Duration'  => 5,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Vocal control and ache.',
					),
					array(
						'title'     => 'Born Under Punches',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Looped funk mechanism.',
					),
					array(
						'title'     => 'Once in a Lifetime',
						'Track #'   => 4,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Sermon, groove, and existential joke.',
					),
					array(
						'title'     => 'Burning Down the House',
						'Track #'   => 1,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Pop-funk direct hit.',
					),
					array(
						'title'     => 'This Must Be the Place',
						'Track #'   => 9,
						'Duration'  => 5,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Plain tenderness from a nervous band.',
					),
					array(
						'title'     => 'Buggin Out',
						'Track #'   => 2,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Bassline and handoff chemistry.',
					),
					array(
						'title'     => 'Scenario',
						'Track #'   => 14,
						'Duration'  => 4,
						'Mood'      => 'Restless',
						'Favorite?' => true,
						'Notes'     => 'Crew-track energy.',
					),
					array(
						'title'     => 'Electric Relaxation',
						'Track #'   => 8,
						'Duration'  => 4,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Late-night loop and conversational ease.',
					),
					array(
						'title'     => 'Award Tour',
						'Track #'   => 3,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => false,
						'Notes'     => 'Travelogue bounce.',
					),
					array(
						'title'     => 'Mysterons',
						'Track #'   => 1,
						'Duration'  => 5,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Instant atmosphere.',
					),
					array(
						'title'     => 'Glory Box',
						'Track #'   => 11,
						'Duration'  => 5,
						'Mood'      => 'Nocturnal',
						'Favorite?' => true,
						'Notes'     => 'Slow, theatrical closer.',
					),
					array(
						'title'     => 'The Rip',
						'Track #'   => 3,
						'Duration'  => 4,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Slow build into motorik pulse.',
					),
					array(
						'title'     => 'Machine Gun',
						'Track #'   => 5,
						'Duration'  => 5,
						'Mood'      => 'Restless',
						'Favorite?' => false,
						'Notes'     => 'Harsh grid.',
					),
					array(
						'title'     => 'andata',
						'Track #'   => 1,
						'Duration'  => 4,
						'Mood'      => 'Minimal',
						'Favorite?' => true,
						'Notes'     => 'Piano, breath, and quiet electronics.',
					),
					array(
						'title'     => 'fullmoon',
						'Track #'   => 5,
						'Duration'  => 5,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Gentle pulse and fractured voice.',
					),
					array(
						'title'     => 'Cranes in the Sky',
						'Track #'   => 8,
						'Duration'  => 4,
						'Mood'      => 'Reflective',
						'Favorite?' => true,
						'Notes'     => 'Sparse arrangement and suspended feeling.',
					),
					array(
						'title'     => 'Dont Touch My Hair',
						'Track #'   => 9,
						'Duration'  => 4,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Soft surface, firm boundary.',
					),
					array(
						'title'     => 'Things I Imagined',
						'Track #'   => 1,
						'Duration'  => 2,
						'Mood'      => 'Minimal',
						'Favorite?' => false,
						'Notes'     => 'Looped incantation.',
					),
					array(
						'title'     => 'Binz',
						'Track #'   => 8,
						'Duration'  => 2,
						'Mood'      => 'Bright',
						'Favorite?' => true,
						'Notes'     => 'Tiny, breezy, and sticky.',
					),
				),
			),
		);
	}

	/**
	 * Returns the work collection specs.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	private function work_collections(): array {
		return array(
			array(
				'title'   => 'Team members',
				'slug'    => 'people',
				'icon'    => '👤',
				'fields'  => array(
					'Role'     => $this->select_field(
						array(
							'Engineer'   => 'blue',
							'Designer'   => 'pink',
							'Researcher' => 'purple',
							'Writer'     => 'green',
							'Lead'       => 'orange',
						)
					),
					'Team'     => $this->select_field(
						array(
							'Product'  => 'blue',
							'Platform' => 'purple',
							'Design'   => 'pink',
							'Research' => 'green',
							'Docs'     => 'yellow',
						)
					),
					'Email'    => 'email',
					'Phone'    => 'phone',
					'Location' => 'place',
					'Capacity' => $this->number_field(
						array(
							'display'  => 'ring',
							'divideBy' => 100,
						)
					),
					'Notes'    => 'text',
				),
				'entries' => array(
					array(
						'title'    => 'Miguel Fonseca',
						'Role'     => 'Lead',
						'Team'     => 'Product',
						'Email'    => 'miguel@example.com',
						'Phone'    => '+1 555-0101',
						'Location' => $this->place( 'Lisbon', 38.7223, -9.1393 ),
						'Capacity' => 80,
						'Notes'    => 'Product direction and the first-run experience.',
					),
					array(
						'title'    => 'Hector Prieto',
						'Role'     => 'Engineer',
						'Team'     => 'Platform',
						'Email'    => 'hector@example.com',
						'Phone'    => '+1 555-0102',
						'Location' => $this->place( 'Madrid', 40.4168, -3.7038 ),
						'Capacity' => 70,
						'Notes'    => 'Core shell, editor, and relation work.',
					),
					array(
						'title'    => 'Ava Chen',
						'Role'     => 'Designer',
						'Team'     => 'Design',
						'Email'    => 'ava@example.com',
						'Phone'    => '+1 555-0103',
						'Location' => $this->place( 'Toronto', 43.6532, -79.3832 ),
						'Capacity' => 60,
						'Notes'    => 'Interaction design and polish passes.',
					),
					array(
						'title'    => 'Sam Rivera',
						'Role'     => 'Researcher',
						'Team'     => 'Research',
						'Email'    => 'sam@example.com',
						'Phone'    => '+1 555-0104',
						'Location' => $this->place( 'Chicago', 41.8781, -87.6298 ),
						'Capacity' => 50,
						'Notes'    => 'Competitive research and user notes.',
					),
					array(
						'title'    => 'Nora Singh',
						'Role'     => 'Writer',
						'Team'     => 'Docs',
						'Email'    => 'nora@example.com',
						'Phone'    => '+1 555-0105',
						'Location' => $this->place( 'London', 51.5072, -0.1276 ),
						'Capacity' => 65,
						'Notes'    => 'Guides, release notes, and first-run copy.',
					),
					array(
						'title'    => 'Leo Martin',
						'Role'     => 'Engineer',
						'Team'     => 'Product',
						'Email'    => 'leo@example.com',
						'Phone'    => '+1 555-0106',
						'Location' => $this->place( 'Paris', 48.8566, 2.3522 ),
						'Capacity' => 55,
						'Notes'    => 'DataViews workflows and inline editing.',
					),
					array(
						'title'    => 'Mina Park',
						'Role'     => 'Designer',
						'Team'     => 'Design',
						'Email'    => 'mina@example.com',
						'Phone'    => '+1 555-0107',
						'Location' => $this->place( 'Seoul', 37.5665, 126.978 ),
						'Capacity' => 45,
						'Notes'    => 'Visual systems and accessibility checks.',
					),
					array(
						'title'    => 'Owen Brooks',
						'Role'     => 'Researcher',
						'Team'     => 'Research',
						'Email'    => 'owen@example.com',
						'Phone'    => '+1 555-0108',
						'Location' => $this->place( 'Dublin', 53.3498, -6.2603 ),
						'Capacity' => 40,
						'Notes'    => 'Content modeling examples and import notes.',
					),
					array(
						'title'    => 'Priya Shah',
						'Role'     => 'Lead',
						'Team'     => 'Platform',
						'Email'    => 'priya@example.com',
						'Phone'    => '+1 555-0109',
						'Location' => $this->place( 'Mumbai', 19.076, 72.8777 ),
						'Capacity' => 70,
						'Notes'    => 'Technical planning and release triage.',
					),
					array(
						'title'    => 'Eli Novak',
						'Role'     => 'Writer',
						'Team'     => 'Docs',
						'Email'    => 'eli@example.com',
						'Phone'    => '+1 555-0110',
						'Location' => $this->place( 'Prague', 50.0755, 14.4378 ),
						'Capacity' => 50,
						'Notes'    => 'Field guides and short walkthroughs.',
					),
					array(
						'title'    => 'Rae Kim',
						'Role'     => 'Engineer',
						'Team'     => 'Platform',
						'Email'    => 'rae@example.com',
						'Phone'    => '+1 555-0111',
						'Location' => $this->place( 'Vancouver', 49.2827, -123.1207 ),
						'Capacity' => 60,
						'Notes'    => 'Performance, pagination, and state cleanup.',
					),
				),
			),
			array(
				'title'   => 'Projects',
				'slug'    => 'projects',
				'icon'    => '🧭',
				'fields'  => array(
					'Status'      => $this->select_field(
						array(
							'Backlog'     => 'gray',
							'Planned'     => 'blue',
							'In progress' => 'yellow',
							'Review'      => 'purple',
							'Shipped'     => 'green',
						)
					),
					'Priority'    => $this->select_field(
						array(
							'Low'    => 'gray',
							'Medium' => 'blue',
							'High'   => 'orange',
							'Urgent' => 'red',
						)
					),
					'Kickoff'     => 'date',
					'Due'         => 'date',
					'Tags'        => $this->multiselect_field(
						array(
							'editor'        => 'blue',
							'data'          => 'green',
							'dev-env'       => 'orange',
							'research'      => 'purple',
							'documentation' => 'yellow',
							'design'        => 'pink',
						)
					),
					'Progress'    => $this->number_field( array( 'display' => 'bar' ) ),
					'Budget'      => $this->number_field(
						array(
							'style'    => 'currency',
							'currency' => 'EUR',
							'decimals' => 0,
						)
					),
					'Blocked?'    => 'checkbox',
					'Project URL' => 'url',
					'Notes'       => 'text',
				),
				'entries' => array(
					array(
						'title'       => 'Prepare public beta workspace',
						'Status'      => 'In progress',
						'Priority'    => 'Urgent',
						'Kickoff'     => '2026-06-02',
						'Due'         => '2026-06-17',
						'Tags'        => array( 'dev-env', 'data', 'documentation' ),
						'Progress'    => 70,
						'Budget'      => 12000,
						'Blocked?'    => false,
						'Project URL' => 'https://example.com/projects/public-beta-workspace',
						'Notes'       => 'Make a fresh Cortext workspace feel clear from the first page.',
					),
					array(
						'title'       => 'Relation field polish',
						'Status'      => 'Review',
						'Priority'    => 'High',
						'Kickoff'     => '2026-06-02',
						'Due'         => '2026-06-20',
						'Tags'        => array( 'data', 'editor' ),
						'Progress'    => 60,
						'Budget'      => 8000,
						'Blocked?'    => false,
						'Project URL' => 'https://example.com/projects/relation-polish',
						'Notes'       => 'Make linked rows easy to read, open, and edit from a table.',
					),
					array(
						'title'       => 'Row detail editing',
						'Status'      => 'Planned',
						'Priority'    => 'High',
						'Kickoff'     => '2026-06-10',
						'Due'         => '2026-07-03',
						'Tags'        => array( 'editor', 'data' ),
						'Progress'    => 25,
						'Budget'      => 15000,
						'Blocked?'    => false,
						'Project URL' => '',
						'Notes'       => 'Give collection rows enough room to read like documents.',
					),
					array(
						'title'       => 'Collection icon pass',
						'Status'      => 'Shipped',
						'Priority'    => 'Medium',
						'Kickoff'     => '2026-06-05',
						'Due'         => '2026-06-21',
						'Tags'        => array( 'design', 'editor' ),
						'Progress'    => 100,
						'Budget'      => 4000,
						'Blocked?'    => false,
						'Project URL' => 'https://example.com/projects/icons',
						'Notes'       => 'Make collection rows easy to recognize in the sidebar and picker.',
					),
					array(
						'title'       => 'Import modeling guide',
						'Status'      => 'Backlog',
						'Priority'    => 'Medium',
						'Kickoff'     => '',
						'Due'         => '2026-07-12',
						'Tags'        => array( 'research', 'documentation' ),
						'Progress'    => 10,
						'Budget'      => 6000,
						'Blocked?'    => false,
						'Project URL' => '',
						'Notes'       => 'Turn common workspace shapes into clear import examples.',
					),
					array(
						'title'       => 'DataViews saved views',
						'Status'      => 'Planned',
						'Priority'    => 'Medium',
						'Kickoff'     => '2026-06-18',
						'Due'         => '2026-07-18',
						'Tags'        => array( 'data', 'editor' ),
						'Progress'    => 15,
						'Budget'      => 10000,
						'Blocked?'    => true,
						'Project URL' => 'https://example.com/projects/saved-views',
						'Notes'       => 'Waiting on the storage shape for named views.',
					),
					array(
						'title'       => 'Public collection templates',
						'Status'      => 'Backlog',
						'Priority'    => 'Low',
						'Kickoff'     => '',
						'Due'         => '',
						'Tags'        => array( 'design', 'research' ),
						'Progress'    => 0,
						'Budget'      => 9000,
						'Blocked?'    => false,
						'Project URL' => 'https://example.com/projects/public-templates',
						'Notes'       => 'Explore how collection views should read on published pages.',
					),
					array(
						'title'       => 'Performance baseline',
						'Status'      => 'Planned',
						'Priority'    => 'High',
						'Kickoff'     => '2026-06-12',
						'Due'         => '2026-06-28',
						'Tags'        => array( 'data', 'dev-env' ),
						'Progress'    => 20,
						'Budget'      => 5000,
						'Blocked?'    => false,
						'Project URL' => '',
						'Notes'       => 'Use larger workspaces to watch loading, pagination, rollups, and relation previews.',
					),
				),
			),
			array(
				'title'   => 'Tasks',
				'slug'    => 'tasks',
				'icon'    => '✅',
				'fields'  => array(
					'Status'   => $this->status_field(
						array(
							'todo'        => array( 'Todo' => 'gray' ),
							'in_progress' => array(
								'Doing'   => 'yellow',
								'Review'  => 'purple',
								'Blocked' => 'red',
							),
							'done'        => array( 'Done' => 'green' ),
						),
						array(
							'Review'  => 'in_review',
							'Blocked' => 'paused',
						)
					),
					'Type'     => $this->select_field(
						array(
							'Feature'  => 'blue',
							'Chore'    => 'gray',
							'Docs'     => 'yellow',
							'Research' => 'purple',
						)
					),
					'Effort'   => 'number',
					'Due'      => 'date',
					'Reminder' => 'datetime',
					'Tags'     => $this->multiselect_field(
						array(
							'api'     => 'purple',
							'ui'      => 'blue',
							'content' => 'green',
							'testing' => 'yellow',
							'cleanup' => 'gray',
							'blocked' => 'red',
						)
					),
					'Done?'    => 'checkbox',
					'Reviewer' => 'person',
					'URL'      => 'url',
					'Notes'    => 'text',
				),
				'entries' => array(
					array(
						'title'    => 'Connect catalog records',
						'Status'   => 'Doing',
						'Type'     => 'Feature',
						'Effort'   => 8,
						'Due'      => '2026-06-07',
						'Reminder' => '2026-06-06T10:00:00',
						'Tags'     => array( 'content', 'api' ),
						'Done?'    => false,
						'Reviewer' => $this->default_seed_user_id(),
						'URL'      => 'https://example.com/tasks/connect-catalog-records',
						'Notes'    => 'Keep books, albums, projects, and people linked in a way someone can follow.',
					),
					array(
						'title'    => 'Check collection icons in the sidebar',
						'Status'   => 'Done',
						'Type'     => 'Feature',
						'Effort'   => 3,
						'Due'      => '2026-06-08',
						'Reminder' => '2026-06-07T15:00:00',
						'Tags'     => array( 'ui' ),
						'Done?'    => true,
						'Reviewer' => $this->default_seed_user_id(),
						'URL'      => '',
						'Notes'    => 'Collection icons should sit comfortably next to page icons.',
					),
					array(
						'title'    => 'Review author rollups',
						'Status'   => 'Doing',
						'Type'     => 'Feature',
						'Effort'   => 5,
						'Due'      => '2026-06-09',
						'Reminder' => '',
						'Tags'     => array( 'api', 'testing' ),
						'Done?'    => false,
						// Someone without an account on the site, next to a user.
						'Reviewer' => array(
							'users'  => array( $this->default_seed_user_id() ),
							'guests' => array( array( 'name' => 'Rosa Ortega' ) ),
						),
						'URL'      => '',
						'Notes'    => 'Book count, latest book, genres, and average rating should agree with the linked rows.',
					),
					array(
						'title'    => 'Review album rollups',
						'Status'   => 'Todo',
						'Type'     => 'Feature',
						'Effort'   => 5,
						'Due'      => '2026-06-10',
						'Reminder' => '',
						'Tags'     => array( 'api', 'content' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Track count, runtime, and mood rollups make nested relations easy to inspect.',
					),
					array(
						'title'    => 'Refresh welcome page copy',
						'Status'   => 'Doing',
						'Type'     => 'Docs',
						'Effort'   => 4,
						'Due'      => '2026-06-11',
						'Reminder' => '2026-06-10T09:30:00',
						'Tags'     => array( 'content', 'ui' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'The first page should sound like a useful welcome, not a release note.',
					),
					array(
						'title'    => 'Add guide pages to the tour',
						'Status'   => 'Todo',
						'Type'     => 'Docs',
						'Effort'   => 3,
						'Due'      => '2026-06-12',
						'Reminder' => '',
						'Tags'     => array( 'content' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Add a few normal paragraphs around collection views so the pages feel written, not assembled.',
					),
					array(
						'title'    => 'Check relation picker with dozens of rows',
						'Status'   => 'Todo',
						'Type'     => 'Research',
						'Effort'   => 3,
						'Due'      => '2026-06-13',
						'Reminder' => '',
						'Tags'     => array( 'testing', 'ui' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Use books, albums, and tasks to test search behavior.',
					),
					array(
						'title'    => 'Review option colors',
						'Status'   => 'Review',
						'Type'     => 'Chore',
						'Effort'   => 2,
						'Due'      => '2026-06-09',
						'Reminder' => '',
						'Tags'     => array( 'cleanup' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'New rows should use the same named palette colors.',
					),
					array(
						'title'    => 'Review ownership relations',
						'Status'   => 'Todo',
						'Type'     => 'Feature',
						'Effort'   => 3,
						'Due'      => '2026-06-14',
						'Reminder' => '',
						'Tags'     => array( 'api' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Projects should point to owners, and tasks should point to assignees.',
					),
					array(
						'title'    => 'Review task relation examples',
						'Status'   => 'Todo',
						'Type'     => 'Chore',
						'Effort'   => 4,
						'Due'      => '2026-06-15',
						'Reminder' => '',
						'Tags'     => array( 'content' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Spread tasks across projects and people without making the table noisy.',
					),
					array(
						'title'    => 'Refresh guide pages after edits',
						'Status'   => 'Todo',
						'Effort'   => 2,
						'Due'      => '2026-06-16',
						'Reminder' => '',
						'Tags'     => array( 'testing' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Guide pages should pick up the latest copy when the workspace is refreshed.',
					),
					array(
						'title'    => 'Explain fresh workspace setup',
						'Status'   => 'Done',
						'Type'     => 'Docs',
						'Effort'   => 1,
						'Due'      => '2026-06-01',
						'Reminder' => '',
						'Tags'     => array( 'content' ),
						'Done?'    => true,
						'URL'      => '',
						'Notes'    => 'Keep the reset path easy to find for anyone who wants to start over.',
					),
					array(
						'title'    => 'Check relation fields in row detail',
						'Status'   => 'Blocked',
						'Type'     => 'Research',
						'Effort'   => 5,
						'Due'      => '2026-06-21',
						'Reminder' => '',
						'Tags'     => array( 'blocked', 'api' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Relation fields should read clearly when a row opens as a page.',
					),
					array(
						'title'    => 'Review sidebar icon spacing',
						'Status'   => 'Review',
						'Effort'   => 2,
						'Due'      => '2026-06-09',
						'Reminder' => '',
						'Tags'     => array( 'ui' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Collection title buttons need stable text truncation.',
					),
					array(
						'title'    => 'Review publisher catalog examples',
						'Status'   => 'Todo',
						'Type'     => 'Feature',
						'Effort'   => 4,
						'Due'      => '2026-06-18',
						'Reminder' => '',
						'Tags'     => array( 'content', 'api' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Books should point to publishers, and publishers should roll up counts.',
					),
					array(
						'title'    => 'Review label catalog examples',
						'Status'   => 'Todo',
						'Type'     => 'Feature',
						'Effort'   => 4,
						'Due'      => '2026-06-19',
						'Reminder' => '',
						'Tags'     => array( 'content', 'api' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Albums should point to labels, and labels should roll up releases.',
					),
					array(
						'title'    => 'Check table horizontal scroll',
						'Status'   => 'Todo',
						'Type'     => 'Research',
						'Effort'   => 3,
						'Due'      => '2026-06-22',
						'Reminder' => '',
						'Tags'     => array( 'testing', 'ui' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Larger field sets should make scroll behavior visible.',
					),
					array(
						'title'    => 'Review task footer calculations',
						'Status'   => 'Todo',
						'Type'     => 'Feature',
						'Effort'   => 2,
						'Due'      => '2026-06-22',
						'Reminder' => '',
						'Tags'     => array( 'ui', 'testing' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Effort and status fields are good calculation candidates.',
					),
					array(
						'title'    => 'Review collection creation defaults',
						'Status'   => 'Todo',
						'Type'     => 'Research',
						'Effort'   => 3,
						'Due'      => '2026-06-24',
						'Reminder' => '',
						'Tags'     => array( 'api' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'New user-created collections still start empty.',
					),
					array(
						'title'    => 'Design row page opening states',
						'Status'   => 'Todo',
						'Type'     => 'Feature',
						'Effort'   => 5,
						'Due'      => '2026-06-25',
						'Reminder' => '',
						'Tags'     => array( 'ui', 'design' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Side, modal, and full-page modes need predictable transitions.',
					),
					array(
						'title'    => 'Draft import notes',
						'Status'   => 'Todo',
						'Type'     => 'Docs',
						'Effort'   => 3,
						'Due'      => '2026-06-26',
						'Reminder' => '',
						'Tags'     => array( 'content' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Describe how related records should arrive during an import.',
					),
					array(
						'title'    => 'Profile rollup formatting',
						'Status'   => 'Todo',
						'Type'     => 'Research',
						'Effort'   => 4,
						'Due'      => '2026-06-27',
						'Reminder' => '',
						'Tags'     => array( 'api', 'testing' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Large workspaces make rollup timing easier to spot.',
					),
					array(
						'title'    => 'Review empty date displays',
						'Status'   => 'Todo',
						'Effort'   => 2,
						'Due'      => '2026-06-20',
						'Reminder' => '',
						'Tags'     => array( 'ui' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Backlog projects intentionally keep blank dates.',
					),
					array(
						'title'    => 'Write quick tour checklist',
						'Status'   => 'Todo',
						'Type'     => 'Docs',
						'Effort'   => 3,
						'Due'      => '2026-06-23',
						'Reminder' => '',
						'Tags'     => array( 'content', 'testing' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Keep the tour short enough for someone to finish in a few minutes.',
					),
					array(
						'title'    => 'Check collection home preference with icons',
						'Status'   => 'Todo',
						'Effort'   => 2,
						'Due'      => '2026-06-24',
						'Reminder' => '',
						'Tags'     => array( 'testing', 'ui' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Collections can be homes too.',
					),
					array(
						'title'    => 'Retire outdated content references',
						'Status'   => 'Todo',
						'Type'     => 'Chore',
						'Effort'   => 2,
						'Due'      => '2026-06-24',
						'Reminder' => '',
						'Tags'     => array( 'cleanup' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Old collection names should not leak into a fresh workspace.',
					),
					array(
						'title'    => 'Plan saved view examples',
						'Status'   => 'Blocked',
						'Type'     => 'Feature',
						'Effort'   => 5,
						'Due'      => '2026-07-06',
						'Reminder' => '',
						'Tags'     => array( 'blocked', 'api' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Waiting for the named-view storage shape.',
					),
					array(
						'title'    => 'Review mobile table density',
						'Status'   => 'Todo',
						'Type'     => 'Research',
						'Effort'   => 3,
						'Due'      => '2026-06-30',
						'Reminder' => '',
						'Tags'     => array( 'ui', 'testing' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Dense rows make cramped mobile states easier to see.',
					),
					array(
						'title'    => 'Review cover image fallbacks',
						'Status'   => 'Todo',
						'Effort'   => 2,
						'Due'      => '2026-07-01',
						'Reminder' => '',
						'Tags'     => array( 'testing' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Bundled cover assets should load without a network lookup.',
					),
					array(
						'title'    => 'Draft relation-chip tour',
						'Status'   => 'Todo',
						'Type'     => 'Docs',
						'Effort'   => 2,
						'Due'      => '2026-07-02',
						'Reminder' => '',
						'Tags'     => array( 'content' ),
						'Done?'    => false,
						'URL'      => '',
						'Notes'    => 'Use books, albums, and tasks to show three different relation patterns.',
					),
				),
			),
			// Bugs and Recommendations have no rows of their own. Every row
			// in them comes from another collection, see `shared_trait_rows()`.
			// Bugs is a kind of Tasks, see `KIND_OF`.
			array(
				'title'   => 'Bugs',
				'slug'    => 'bugs',
				'icon'    => '🐞',
				'fields'  => array(
					'Severity'           => $this->select_field(
						array(
							'Critical' => 'red',
							'Major'    => 'orange',
							'Minor'    => 'yellow',
						)
					),
					'Browser'            => $this->multiselect_field(
						array(
							'Chrome'  => 'blue',
							'Firefox' => 'orange',
							'Safari'  => 'gray',
						)
					),
					'Reported'           => 'date',
					'Steps to reproduce' => 'text',
				),
				'entries' => array(),
			),
			array(
				'title'   => 'Recommendations',
				'slug'    => 'recommendations',
				'icon'    => '💡',
				'fields'  => array(
					'Why'      => 'text',
					'Added on' => 'date',
				),
				'entries' => array(),
			),
			array(
				'title'   => 'Notes',
				'slug'    => 'notes',
				'icon'    => '📝',
				'cover'   => CORTEXT_PATH . 'seed-assets/covers/collection-notes.jpg',
				'fields'  => array(
					'Tags'    => $this->multiselect_field(
						array(
							'Idea'      => 'purple',
							'Reference' => 'blue',
							'Decision'  => 'green',
							'Draft'     => 'gray',
						)
					),
					'Pinned?' => 'checkbox',
				),
				'entries' => $this->note_entries(),
			),
			// Meetings has no rows of its own: each one is a note that also
			// wears it, see `shared_trait_rows()`.
			array(
				'title'   => 'Meetings',
				'slug'    => 'meetings',
				'icon'    => '📅',
				'fields'  => array(
					'Date' => 'datetime',
					'Type' => $this->select_field(
						array(
							'Planning'    => 'blue',
							'Weekly sync' => 'green',
							'Retro'       => 'purple',
						)
					),
				),
				'entries' => array(),
			),
		);
	}

	/**
	 * Returns the Notes rows. Notes carry their own body instead of the
	 * generated summary, since the body is the point of a note.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	private function note_entries(): array {
		return array(
			array(
				'title'   => 'Naming ideas for saved views',
				'Tags'    => array( 'Idea', 'Draft' ),
				'Pinned?' => false,
				'body'    => array(
					$this->paragraph( 'Saved views need a name people get without a tooltip. A few options from the last discussion:' ),
					$this->list_block(
						array(
							'Views: short, but it clashes with the layout switcher.',
							'Saved filters: accurate, but a view also keeps sorting and columns.',
							'Bookmarks: friendly, though it sounds like a browser feature.',
						)
					),
					$this->paragraph( 'Leaning towards Views and renaming the layout switcher to Layout.' ),
				),
			),
			array(
				'title'   => 'How we write UI copy',
				'Tags'    => array( 'Reference' ),
				'Pinned?' => true,
				'body'    => array(
					$this->paragraph( 'A short reference for buttons, notices, and empty states.' ),
					$this->list_block(
						array(
							'Say what happens, not what the system does.',
							'Prefer friendly words when they are just as clear.',
							'Errors explain what to try next.',
							'Sentence case everywhere, including buttons.',
						)
					),
				),
			),
			array(
				'title'   => 'Sample data checklist',
				'Tags'    => array( 'Reference' ),
				'Pinned?' => false,
				'body'    => array(
					$this->paragraph( 'Things the sample workspace should show without anyone setting them up:' ),
					$this->to_do_list(
						array(
							'Relations in both directions, with rollups.' => true,
							'Rows that belong to more than one collection.' => true,
							'Covers and icons that load offline.'         => false,
							'Pages with collection views inside them.'    => false,
						)
					),
				),
			),
			array(
				'title'   => 'Public beta kickoff',
				'Tags'    => array( 'Decision' ),
				'Pinned?' => true,
				'body'    => array(
					$this->heading( 'Agenda', 2 ),
					$this->list_block(
						array(
							'What the public beta has to show on day one.',
							'Who owns the sample workspace.',
							'Dates for the first review.',
						)
					),
					$this->heading( 'Decisions', 2 ),
					$this->list_block(
						array(
							'The sample workspace ships with connected catalogs, not flat tables.',
							'Miguel owns the beta plan; Hector owns relation polish.',
						)
					),
					$this->heading( 'Action items', 2 ),
					$this->to_do_list(
						array(
							'Hector: connect the catalog records.' => true,
							'Nora: rewrite the welcome page.'      => false,
						)
					),
				),
			),
			array(
				'title'   => 'Weekly sync, June 9',
				'Tags'    => array(),
				'Pinned?' => false,
				'body'    => array(
					$this->heading( 'Updates', 2 ),
					$this->list_block(
						array(
							'Author and album rollups are in review.',
							'The welcome page copy is close; one more pass on the intro.',
						)
					),
					$this->heading( 'Blockers', 2 ),
					$this->paragraph( 'Relation fields in row detail are blocked on the new peek layout.' ),
					$this->heading( 'Action items', 2 ),
					$this->list_block(
						array(
							'Hector: unblock row detail once the peek lands.',
							'Nora: add guide pages to the tour.',
						)
					),
				),
			),
			array(
				'title'   => 'Relation polish retro',
				'Tags'    => array( 'Decision' ),
				'Pinned?' => false,
				'body'    => array(
					$this->heading( 'What went well', 2 ),
					$this->list_block(
						array(
							'Relation chips read well in dense tables.',
							'Rollups caught two broken links in the sample data.',
						)
					),
					$this->heading( 'What to change', 2 ),
					$this->list_block(
						array(
							'Test with dozens of related rows earlier.',
							'Review empty states before polishing the full ones.',
						)
					),
				),
			),
		);
	}

	/**
	 * Seeds a small realistic workspace hierarchy with starter content.
	 *
	 * @param array $collection_ids Collection IDs keyed by seeded collection slug.
	 * @return int Seeded Workspace page ID.
	 */
	private function seed_pages( array $collection_ids ): int {
		$tree = array(
			array(
				'title'          => 'Welcome to Cortext',
				'workspace_home' => true,
				'icon'           => '🏠',
				'cover'          => CORTEXT_PATH . 'seed-assets/covers/page-welcome.jpg',
				'content'        => $this->page_content(
					array(
						$this->paragraph( 'Welcome to Cortext. This workspace is intentionally small: a few pages, a handful of collections, and enough links to show how writing and structured data sit together.' ),
						$this->quote_block( 'Start with Getting started, then open the team, library, and music examples when you want to see the same idea applied to real records.' ),
						$this->heading( 'What to try first', 2 ),
						$this->list_block(
							array(
								'Read Getting started for a quick walkthrough.',
								'Open Team Workspace to see projects, tasks, and team members together.',
								'Browse Library, books and music, when you want denser examples.',
								'Open any row to see how a record can also read like a page.',
							)
						),
						$this->callout_block(
							$this->paragraph( 'Type / anywhere to add a block, like a callout such as this one.' ),
							array(
								'type'  => 'emoji',
								'value' => '💡',
							),
							'gray-tint'
						),
					)
				),
				'children'       => array(
					array(
						'title'    => 'Getting started',
						'icon'     => '🧭',
						'content'  => $this->page_content(
							array(
								$this->paragraph( 'Start here if you have a few minutes. These steps walk through the bits that make Cortext different: embedded tables, linked rows, row pages, and rollups.' ),
								$this->heading( 'First steps', 2 ),
								$this->list_block(
									array(
										'Open Team Workspace and scan the project table.',
										'Open a project row, then follow its linked tasks.',
										'Open a team member and check the work connected to them.',
										'Browse Library once you want a denser example.',
										'Read Modeling guide for the thinking behind the structure.',
									),
									true
								),
								$this->callout_block(
									$this->paragraph( 'Every document in a collection is also a page. Open one and keep writing below its properties.' ),
									array(
										'type' => 'wp',
										'name' => 'info',
									),
									'blue-tint'
								),
								$this->columns_block(
									array(
										$this->heading( 'Pages', 3 ) . $this->paragraph( 'Write freely and nest pages inside pages. Mention a document or a teammate with @. A mentioned document lists the link back.' ),
										$this->heading( 'Collections', 3 ) . $this->paragraph( 'Give documents traits and they gather in tables you can sort, filter, group, and total.' ),
									)
								),
								$this->details_block(
									'What is a trait?',
									$this->paragraph( 'A trait says what a document is: a Book, a Task, a Note. Each trait brings its properties, and every document with it shows up in the same collection. A document can have more than one.' )
								),
								$this->heading( 'Projects at a glance', 2 ),
								$this->data_view_block(
									$collection_ids['projects'] ?? 0,
									array(
										'type'         => 'list',
										'fieldsByType' => array(
											'list' => $this->data_view_field_ids_by_titles(
												$collection_ids['projects'] ?? 0,
												array( 'Status', 'Owner', 'Progress' )
											),
										),
									)
								),
								$this->heading( 'Learn more', 2 ),
								$this->paragraph( 'Paste a link on an empty line and pick Bookmark to show it as a card like these.' ),
								$this->bookmark_block(
									'https://wordpress.org/documentation/',
									array(
										'title'       => 'Documentation | WordPress.org',
										'description' => "We've got a variety of resources to help you get the most out of WordPress.",
										'image'       => 'https://wordpress.org/files/2022/08/embed-image.png',
										'icon'        => 'https://s.w.org/favicon.ico?2',
									)
								),
								$this->bookmark_block(
									'https://developer.wordpress.org/block-editor/',
									array(
										'title'       => 'Block Editor Handbook | Developer.WordPress.org',
										'description' => 'Welcome to the Block Editor Handbook.',
										'image'       => 'https://developer.wordpress.org/wp-content/themes/wporg-developer-2023/images/opengraph-image.png',
										'icon'        => 'https://s.w.org/favicon.ico?2',
									)
								),
								$this->mention_paragraph(
									'Paste the link of a Cortext document and pick Mention to get a link like %s. The document lists this page in its backlinks.',
									array(
										array( 'projects', 'Prepare public beta workspace' ),
									)
								),
								sprintf(
									"<!-- wp:paragraph -->\n<p>%s</p>\n<!-- /wp:paragraph -->",
									sprintf(
										esc_html( 'Any other link becomes a chip with the page title and the site icon, like %s. Those never count as backlinks.' ),
										$this->link_mention_anchor(
											'https://wordpress.org/documentation/',
											'Documentation | WordPress.org',
											'https://s.w.org/favicon.ico?2'
										)
									)
								),
							)
						),
						'children' => array(
							array(
								'title'       => 'Modeling guide',
								'icon'        => '📐',
								// Ends with links to its subpages, like pages made with /page.
								'child_links' => true,
								'content'     => $this->page_content(
									array(
										$this->paragraph( 'The model is intentionally plain: make collections for things you would open, link records when one thing really belongs to another, and let rollups do the counting.' ),
										$this->heading( 'How to read this', 2 ),
										$this->list_block(
											array(
												'Books and albums are concrete records with their own fields and page bodies.',
												'Authors, publishers, artists, and labels are related records, not repeated text fields.',
												'Projects, tasks, and team members use the same model for day-to-day work.',
												'Rollups keep summaries close to the record without copying the underlying rows.',
											)
										),
										$this->heading( 'Examples', 2 ),
									)
								),
								'children'    => array(
									array(
										'title'   => 'Relation examples',
										'icon'    => '🔗',
										'content' => $this->page_content(
											array(
												$this->paragraph( 'Most examples keep the edited side single-value and the reverse side multi-value. A book has one author; an author can have many books. Tables stay readable, and the reverse lookup still does useful work.' ),
												$this->data_view_block( $collection_ids['books'] ?? 0 ),
											)
										),
									),
									array(
										'title'   => 'Rollup examples',
										'icon'    => array(
											'type'  => 'wp',
											'name'  => 'chartBar',
											'color' => 'purple',
										),
										'content' => $this->page_content(
											array(
												$this->paragraph( 'Start here for rollups: counts, sums, unique option values, latest dates, and date ranges.' ),
												$this->data_view_block( $collection_ids['authors'] ?? 0 ),
											)
										),
									),
								),
							),
							array(
								'title'   => 'Try these interactions',
								'icon'    => array(
									'type'  => 'wp',
									'name'  => 'check',
									'color' => 'green',
								),
								'content' => $this->page_content(
									array(
										$this->paragraph( 'A few things are worth trying before you close the workspace.' ),
										$this->heading( 'Quick pass', 2 ),
										$this->list_block(
											array(
												'Move through the sidebar and notice how page and collection icons sit in the same tree.',
												'Open relation chips from tables and row pages.',
												'Compare rollup values with the rows they summarize.',
												'Leave the blank dates alone for a moment; they are there to show empty states.',
											)
										),
									)
								),
							),
						),
					),
					array(
						'title'    => 'Team Workspace',
						'icon'     => '🎨',
						'content'  => $this->page_content(
							array(
								$this->paragraph( 'This is a small team space. Projects have owners, tasks have assignees, and each team member gathers the work connected to them. Bugs is a kind of Tasks: every bug is also a task, so it shows up in both tables and has the properties of both.' ),
								$this->heading( 'Work in progress', 2 ),
								$this->data_view_block( $collection_ids['projects'] ?? 0 ),
								$this->paragraph( 'Collection icon pass shipped, so it went to the archive: it left the table, and any task that still links to it shows it greyed out.' ),
								$this->data_view_block(
									$collection_ids['tasks'] ?? 0,
									$this->view_with(
										$collection_ids['tasks'] ?? 0,
										array(
											'groupBy'      => 'Status',
											'calculations' => array( 'Effort' => 'sum' ),
										)
									)
								),
								$this->data_view_block( $collection_ids['bugs'] ?? 0 ),
								$this->data_view_block( $collection_ids['people'] ?? 0 ),
								$this->heading( 'Boards', 2 ),
								$this->paragraph( 'The same tasks and projects as boards, with a column for each status. Drag a card to another column to change its status, or up and down to change its place.' ),
								$this->data_view_block(
									$collection_ids['tasks'] ?? 0,
									$this->view_with(
										$collection_ids['tasks'] ?? 0,
										array(
											'board' => array(
												'groupBy' => 'Status',
												'cards'   => array( 'Type', 'Due' ),
											),
										)
									)
								),
								$this->data_view_block(
									$collection_ids['projects'] ?? 0,
									$this->view_with(
										$collection_ids['projects'] ?? 0,
										array(
											'board' => array(
												'groupBy' => 'Status',
												'cards'   => array( 'Priority' ),
											),
										)
									)
								),
								$this->heading( 'Team picks', 2 ),
								$this->paragraph( 'Books and albums the team recommends. Each one is the same row you find in Bookshelf or Music Catalog.' ),
								$this->data_view_block( $collection_ids['recommendations'] ?? 0 ),
							)
						),
						'children' => array(
							array(
								'title'   => 'Public beta plan',
								'icon'    => self::FLAG_ICON,
								'content' => $this->page_content(
									array(
										$this->paragraph( 'Use this page like a lightweight project brief. The task view stays next to the notes, so the plan, tasks, and owners are in one place.' ),
										$this->callout_block(
											$this->paragraph( 'Beta opens once every task below is done.' ),
											self::FLAG_ICON,
											'blue-tint'
										),
										$this->mention_paragraph(
											'This brief is for %s, which %s owns. Open either one and this page shows up in its backlinks.',
											array(
												array( 'projects', 'Prepare public beta workspace' ),
												array( 'people', 'Miguel Fonseca' ),
											)
										),
										$this->person_mention_paragraph( 'Questions about the plan? Ask %s.', get_current_user_id() ),
										$this->heading( 'Review points', 2 ),
										$this->list_block(
											array(
												'Look for blocked tasks and missing owners.',
												'Open project rows in side mode and full-page mode.',
												'Compare project rollups with the linked task rows.',
											),
											true
										),
										$this->heading( 'Still open', 2 ),
										$this->data_view_block(
											$collection_ids['tasks'] ?? 0,
											$this->view_with(
												$collection_ids['tasks'] ?? 0,
												array(
													'filters' => array( 'Status' => array( 'isNone', array( 'group:done' ) ) ),
													'sort' => array( 'Due', 'asc' ),
												)
											)
										),
									)
								),
							),
							array(
								'title'   => 'Team notes',
								'icon'    => '🗒️',
								'content' => $this->page_content(
									array(
										$this->paragraph( 'Notes the team keeps. A few of them are also meetings: they keep their note and add the date, the type, and who was there.' ),
										$this->mention_paragraph(
											'Pages can have traits too: Modeling guide lives in Getting started and is also a pinned note. %s is locked, so nobody changes it by accident.',
											array( array( 'notes', 'How we write UI copy' ) )
										),
										$this->data_view_block( $collection_ids['notes'] ?? 0 ),
										$this->heading( 'Meetings', 2 ),
										$this->data_view_block( $collection_ids['meetings'] ?? 0 ),
									)
								),
							),
						),
					),
				),
			),
			array(
				'title'    => 'Library',
				'icon'     => '📚',
				'cover'    => CORTEXT_PATH . 'seed-assets/covers/library-interior.jpg',
				'content'  => $this->page_content(
					array(
						$this->paragraph( 'Two catalogs with enough records for filters, search, relation chips, and rollups to feel useful.' ),
						$this->list_block(
							array(
								'Bookshelf keeps books connected to their authors and publishers.',
								'Music Catalog does the same for albums, tracks, artists, and labels.',
							)
						),
						$this->paragraph( 'Done exploring? Move Library to the trash and both catalogs go with it. Your own pages stay put.' ),
					)
				),
				'children' => array(
					array(
						'title'   => 'Bookshelf',
						'icon'    => '📖',
						'content' => $this->page_content(
							array(
								$this->paragraph( 'Books, the authors who wrote them, and the publishers who printed them. Each book links to one author and one publisher, and both sides count what they have.' ),
								$this->heading( 'Catalog', 2 ),
								$this->data_view_block( $collection_ids['books'] ?? 0 ),
								$this->heading( 'Authors and imprints', 2 ),
								$this->data_view_block( $collection_ids['authors'] ?? 0 ),
								$this->data_view_block( $collection_ids['publishers'] ?? 0 ),
							)
						),
					),
					array(
						'title'   => 'Music Catalog',
						'icon'    => array(
							'type'  => 'wp',
							'name'  => 'audio',
							'color' => 'pink',
						),
						'content' => $this->page_content(
							array(
								$this->paragraph( 'Music Catalog has more links than Bookshelf. Albums belong to artists and labels, tracks belong to albums, and album rows summarize the songs attached to them.' ),
								$this->heading( 'Albums and tracks', 2 ),
								$this->data_view_block(
									$collection_ids['albums'] ?? 0,
									array(
										'type'         => 'grid',
										'perPage'      => 25,
										'mediaField'   => 'cover',
										'fieldsByType' => array(
											'grid' => $this->data_view_field_ids_by_titles(
												$collection_ids['albums'] ?? 0,
												array( 'Artist', 'Year', 'Genre', 'Format' )
											),
										),
									)
								),
								$this->data_view_block(
									$collection_ids['tracks'] ?? 0,
									$this->view_with(
										$collection_ids['tracks'] ?? 0,
										array( 'calculations' => array( 'Duration' => 'sum' ) )
									)
								),
								$this->heading( 'Artists and labels', 2 ),
								$this->data_view_block(
									$collection_ids['musicians'] ?? 0,
									array(
										'type'         => 'grid',
										'mediaField'   => $this->files_preview_field_id( $collection_ids['musicians'] ?? 0, 'Photos' ),
										'fieldsByType' => array(
											'grid' => $this->data_view_field_ids_by_titles(
												$collection_ids['musicians'] ?? 0,
												array( 'Country', 'Genres', 'Album count' )
											),
										),
									)
								),
								$this->data_view_block(
									$collection_ids['labels'] ?? 0,
									array(
										'type'         => 'list',
										'fieldsByType' => array(
											'list' => $this->data_view_field_ids_by_titles(
												$collection_ids['labels'] ?? 0,
												array( 'Country', 'Focus', 'Release count' )
											),
										),
									)
								),
							),
							array(
								array( 'title' => 'Table' ),
							)
						),
					),
				),
			),
		);

		$workspace_page_id = 0;
		foreach ( $tree as $node ) {
			$page_id = $this->seed_page_tree( $node, 0 );
			if ( ! empty( $node['workspace_home'] ) ) {
				$workspace_page_id = $page_id;
			}
		}

		return $workspace_page_id;
	}

	private function seed_page_tree( array $node, int $parent_id ): int {
		$page_id = $this->find_seed_page_tree_candidate( (string) $node['title'], $parent_id );

		// Resolve the icon and cover first so the content can carry their
		// blocks from the first write.
		$icon_meta = empty( $node['icon'] ) ? '' : $this->serialize_icon_meta( $node['icon'] );
		$cover_id  = empty( $node['cover'] ) ? 0 : $this->ensure_attachment_from_path( $node['cover'] );
		$has_icon  = '' !== $icon_meta;
		$has_cover = $cover_id > 0;

		if ( $page_id > 0 ) {
			$this->log( "Page '{$node['title']}' already exists (ID {$page_id})." );

			$page            = get_post( $page_id );
			$content_version = (string) get_post_meta( $page_id, SampleContent::PAGE_META, true );
			$needs_update    = $page && (
				(string) $page->post_title !== (string) $node['title'] ||
				(int) $page->post_parent !== $parent_id ||
				( isset( $node['content'] ) && self::PAGE_CONTENT_VERSION !== $content_version )
			);

			$writes_content = $needs_update && isset( $node['content'] );
			if ( $needs_update ) {
				$update = array(
					'ID'          => $page_id,
					'post_title'  => $node['title'],
					'post_parent' => $parent_id,
				);
				if ( $writes_content ) {
					$update['post_content'] = DocumentIdentity::with_identity_blocks( (string) $node['content'], $has_icon, $has_cover );
				}
				wp_update_post( $update );
				$this->log( "Updated page '{$node['title']}' with current sample content." );
			}
			if ( ! $writes_content ) {
				$this->add_missing_identity_blocks( (int) $page_id, $has_icon, $has_cover );
			}
		} else {
			$page_id = wp_insert_post(
				array(
					'post_type'    => Document::POST_TYPE,
					'post_status'  => 'private',
					'post_title'   => $node['title'],
					'post_parent'  => $parent_id,
					'post_content' => DocumentIdentity::with_identity_blocks( (string) ( $node['content'] ?? '' ), $has_icon, $has_cover ),
				),
				true
			);

			if ( is_wp_error( $page_id ) ) {
				$this->error( "Failed to create page '{$node['title']}': " . $page_id->get_error_message() );
			}

			$this->log( "Created page '{$node['title']}' (ID {$page_id})." );
			$writes_content = true;
		}

		if ( $has_icon ) {
			update_post_meta( $page_id, DocumentIdentity::META_KEY, $icon_meta );
		}

		if ( $has_cover ) {
			update_post_meta( $page_id, '_thumbnail_id', $cover_id );
		} elseif ( empty( $node['cover'] ) ) {
			delete_post_meta( $page_id, '_thumbnail_id' );
			$this->remove_page_cover_block( (int) $page_id );
		}

		if ( isset( $node['content'] ) ) {
			update_post_meta( $page_id, SampleContent::PAGE_META, self::PAGE_CONTENT_VERSION );
		}
		$this->archive_seeded_descendant_if_needed(
			(int) $page_id,
			$parent_id,
			ArchiveCascade::PARENT_MARKER_META
		);

		$links_children = $writes_content && ! empty( $node['child_links'] );
		$child_links    = '';
		foreach ( $node['children'] ?? array() as $child ) {
			$child_id = $this->seed_page_tree( $child, (int) $page_id );
			if ( $links_children ) {
				$child_links .= sprintf(
					"<!-- wp:paragraph -->\n<p>%s</p>\n<!-- /wp:paragraph -->",
					$this->mention_anchor( $child_id, (string) $child['title'] )
				);
			}
		}
		// Children get their ids after the page is written, so their links go
		// in afterwards, only when this run wrote the content.
		if ( '' !== $child_links ) {
			wp_update_post(
				array(
					'ID'           => $page_id,
					'post_content' => wp_slash( get_post_field( 'post_content', $page_id, 'raw' ) . $child_links ),
				)
			);
		}

		return (int) $page_id;
	}

	/**
	 * Puts a page under a meeting note, as `/page` in a row does, with a link
	 * to it at the end of the note.
	 */
	private function seed_row_subpages(): void {
		$row_id = $this->entry_id_by_title( 'notes', 'Public beta kickoff' );
		if ( $row_id < 1 ) {
			return;
		}

		$title   = 'Beta launch checklist';
		$page_id = $this->seed_page_tree(
			array(
				'title'   => $title,
				'icon'    => '🚀',
				'content' => $this->page_content(
					array(
						$this->paragraph( 'Everything the kickoff agreed has to be ready on day one.' ),
						$this->to_do_list(
							array(
								'Sample workspace connected and seeded.' => true,
								'Welcome page rewritten.' => false,
								'First review on the calendar.' => false,
							)
						),
					)
				),
			),
			$row_id
		);

		$content = (string) get_post_field( 'post_content', $row_id, 'raw' );
		if ( str_contains( $content, 'data-crtxt-mention="' . $page_id . '"' ) ) {
			return;
		}
		wp_update_post(
			array(
				'ID'           => $row_id,
				'post_content' => wp_slash(
					$content . sprintf(
						'<!-- wp:paragraph --><p>%s</p><!-- /wp:paragraph -->',
						$this->mention_anchor( $page_id, $title )
					)
				),
			)
		);
	}

	/**
	 * Finds a seeded page by title, preferring one under the intended parent
	 * so a page that moved in the sample tree is updated in place.
	 *
	 * @param string $title     Page title to match.
	 * @param int    $parent_id Intended parent page ID.
	 */
	private function find_seed_page_tree_candidate( string $title, int $parent_id ): int {
		$ids = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => self::SEED_LOOKUP_POST_STATUSES,
				'post_parent' => $parent_id,
				'title'       => $title,
				'numberposts' => 1,
				'fields'      => 'ids',
			)
		);
		if ( $ids ) {
			return (int) $ids[0];
		}

		$ids = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => self::SEED_LOOKUP_POST_STATUSES,
				'title'       => $title,
				'numberposts' => 1,
				'fields'      => 'ids',
				// phpcs:ignore WordPress.DB.SlowDBQuery
				'meta_key'    => SampleContent::PAGE_META,
			)
		);
		return $ids ? (int) $ids[0] : 0;
	}

	private function remove_page_cover_block( int $page_id ): void {
		$page = get_post( $page_id );
		if ( ! $page || ! str_contains( $page->post_content, '<!-- wp:cortext/page-cover' ) ) {
			return;
		}

		$blocks = parse_blocks( $page->post_content );
		$blocks = $this->filter_blocks_by_name( $blocks, 'cortext/page-cover' );
		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => serialize_blocks( $blocks ),
			)
		);
	}

	private function filter_blocks_by_name( array $blocks, string $block_name ): array {
		$filtered = array();

		foreach ( $blocks as $block ) {
			if ( ( $block['blockName'] ?? null ) === $block_name ) {
				continue;
			}
			if ( ! empty( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ) {
				$block['innerBlocks'] = $this->filter_blocks_by_name( $block['innerBlocks'], $block_name );
			}
			$filtered[] = $block;
		}

		return $filtered;
	}

	private function seed_workspace_home( int $user_id, int $page_id ): void {
		$current = get_user_meta( $user_id, self::WORKSPACE_HOME_META_KEY, true );
		if ( $this->preference_target_exists( $current ) ) {
			$this->log( 'Workspace home already exists. Skipping.' );
			return;
		}
		if ( ! $this->active_preference_target_exists( $page_id ) ) {
			return;
		}

		update_user_meta( $user_id, self::WORKSPACE_HOME_META_KEY, $page_id );
		$page_title = get_the_title( $page_id );
		$this->log( "Set workspace home to page '{$page_title}' (ID {$page_id})." );
	}

	/**
	 * Seeds a small default favorites list for fresh local workspaces.
	 *
	 * @param int $user_id           Seed user ID.
	 * @param int $workspace_page_id Welcome page ID.
	 */
	private function seed_favorites( int $user_id, int $workspace_page_id ): void {
		$current = get_user_meta( $user_id, self::FAVORITES_META_KEY, true );
		if ( is_array( $current ) && array_filter( $current, array( $this, 'preference_target_exists' ) ) ) {
			$this->log( 'Favorites already exist. Skipping.' );
			return;
		}

		$candidates = array(
			$workspace_page_id,
			$this->find_seeded_page_id( 'Library' ),
			$this->find_seeded_page_id( 'Team Workspace' ),
		);
		$favorites  = array_values( array_unique( array_filter( $candidates, array( $this, 'active_preference_target_exists' ) ) ) );

		if ( ! $favorites ) {
			$this->warning( 'No valid favorites were found to seed.' );
			return;
		}

		update_user_meta( $user_id, self::FAVORITES_META_KEY, $favorites );
		$this->log( sprintf( 'Seeded %d sidebar favorites.', count( $favorites ) ) );
	}

	/**
	 * Returns true when a stored home or favorite still points at a document
	 * outside the trash. Archived targets count, so a value the user saved is
	 * kept.
	 *
	 * @param mixed $raw Stored document ID.
	 */
	private function preference_target_exists( mixed $raw ): bool {
		$id = is_numeric( $raw ) ? (int) $raw : 0;
		if ( $id <= 0 ) {
			return false;
		}

		$post = get_post( $id );
		return $post && Document::POST_TYPE === $post->post_type && 'trash' !== $post->post_status;
	}

	/**
	 * Checks a document the seeder is about to store as a home or favorite.
	 *
	 * @param int $id Document ID.
	 */
	private function active_preference_target_exists( int $id ): bool {
		return $this->preference_target_exists( $id ) && Documents::STATUS_ARCHIVED !== get_post_status( $id );
	}

	private function find_seeded_page_id( string $title ): int {
		$pages = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => self::SEED_LOOKUP_POST_STATUSES,
				'title'       => $title,
				'numberposts' => 1,
				'fields'      => 'ids',
			)
		);

		return $pages ? (int) $pages[0] : 0;
	}

	private function page_content( array $blocks ): string {
		return implode( "\n\n", array_filter( $blocks ) );
	}

	/**
	 * Returns the JSON meta string for a seeded icon. Accepts either a
	 * raw emoji (string) or a structured array describing a WP icon
	 * (`['type' => 'wp', 'name' => ..., 'color' => ...]`), an image icon
	 * sourced from a bundled file (`['type' => 'image', 'source' => path]`),
	 * or an image icon downloaded from a URL (`['type' => 'image', 'url' => url]`).
	 * Returns an empty string when the descriptor can't be resolved (e.g.
	 * the image source is missing) so the caller can skip the meta update.
	 *
	 * @param mixed $icon Icon descriptor.
	 */
	private function serialize_icon_meta( $icon ): string {
		if ( is_string( $icon ) && '' !== $icon ) {
			return (string) wp_json_encode(
				array(
					'type'  => 'emoji',
					'value' => $icon,
				),
				JSON_UNESCAPED_UNICODE
			);
		}

		if ( ! is_array( $icon ) ) {
			return '';
		}

		$type = $icon['type'] ?? '';

		if ( 'svg' === $type ) {
			return DocumentIdentity::sanitize( (string) wp_json_encode( $icon ) );
		}

		if ( 'wp' === $type && ! empty( $icon['name'] ) ) {
			$payload = array(
				'type' => 'wp',
				'name' => $icon['name'],
			);
			if ( ! empty( $icon['color'] ) ) {
				$payload['color'] = $icon['color'];
			}
			return (string) wp_json_encode( $payload );
		}

		if ( 'image' === $type && ! empty( $icon['source'] ) ) {
			$attachment_id = $this->ensure_attachment_from_path( $icon['source'] );
			if ( $attachment_id > 0 ) {
				return (string) wp_json_encode(
					array(
						'type' => 'image',
						'id'   => $attachment_id,
					)
				);
			}
		}

		if ( 'image' === $type && ! empty( $icon['url'] ) ) {
			$attachment_id = null !== $this->image_fetcher ? $this->image_fetcher->ensure_attachment_from_url( $icon['url'] ) : 0;
			if ( $attachment_id > 0 ) {
				return (string) wp_json_encode(
					array(
						'type' => 'image',
						'id'   => $attachment_id,
					)
				);
			}
		}

		return '';
	}

	/**
	 * Copies a plugin-bundled image into uploads and creates an attachment
	 * for it (or returns the existing one keyed by name). Returns the
	 * attachment ID, or 0 on failure. Idempotent across reseeds.
	 *
	 * @param string $source_path Absolute path to the source image file.
	 * @param string $name        Attachment name; defaults to the file name.
	 *                            A row's icon and cover share a file name, so
	 *                            covers pass their own.
	 */
	private function ensure_attachment_from_path( string $source_path, string $name = '' ): int {
		if ( ! file_exists( $source_path ) ) {
			return 0;
		}

		$filename = basename( $source_path );
		$name     = '' !== $name ? $name : pathinfo( $filename, PATHINFO_FILENAME );
		$existing = get_posts(
			array(
				'post_type'      => 'attachment',
				'name'           => sanitize_title( $name ),
				'posts_per_page' => 1,
				'fields'         => 'ids',
				'post_status'    => 'inherit',
			)
		);
		if ( $existing ) {
			return $this->tag_seed_attachment( (int) $existing[0] );
		}

		$upload_dir = wp_upload_dir();
		if ( ! empty( $upload_dir['error'] ) ) {
			return 0;
		}

		$dest = trailingslashit( $upload_dir['path'] ) . wp_unique_filename( $upload_dir['path'], $filename );
		// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		if ( ! @copy( $source_path, $dest ) ) {
			return 0;
		}

		$filetype  = wp_check_filetype( $dest );
		$attach_id = wp_insert_attachment(
			array(
				'guid'           => trailingslashit( $upload_dir['url'] ) . basename( $dest ),
				'post_mime_type' => $filetype['type'] ?? 'image/png',
				'post_title'     => $name,
				'post_content'   => '',
				'post_status'    => 'inherit',
			),
			$dest
		);
		if ( is_wp_error( $attach_id ) || ! $attach_id ) {
			return 0;
		}

		require_once ABSPATH . 'wp-admin/includes/image.php';
		$metadata = wp_generate_attachment_metadata( $attach_id, $dest );
		wp_update_attachment_metadata( $attach_id, $metadata );

		return $this->tag_seed_attachment( (int) $attach_id );
	}

	private function tag_seed_attachment( int $attachment_id ): int {
		if ( $attachment_id > 0 ) {
			( new CortextMedia() )->tag( $attachment_id );
		}

		return $attachment_id;
	}

	/**
	 * Gives an existing row the icon and cover its collection grants when it
	 * has none yet, and reports which of the two it ends up with. Meta the
	 * row already carries wins, so a manually-set icon or cover survives a
	 * reseed.
	 *
	 * @param int    $entry_id        Row post ID.
	 * @param string $collection_slug Source collection slug.
	 * @param string $title           Row title.
	 * @return array{0:bool,1:bool} Whether the row has an icon, and a cover.
	 */
	private function apply_missing_row_identity( int $entry_id, string $collection_slug, string $title ): array {
		$has_icon = '' !== (string) get_post_meta( $entry_id, DocumentIdentity::META_KEY, true );
		if ( ! $has_icon ) {
			$icon_meta = $this->resolve_row_icon_meta( $collection_slug, $title );
			$has_icon  = '' !== $icon_meta;
			if ( $has_icon ) {
				update_post_meta( $entry_id, DocumentIdentity::META_KEY, $icon_meta );
			}
		}

		$has_cover = (int) get_post_meta( $entry_id, '_thumbnail_id', true ) > 0;
		if ( ! $has_cover ) {
			$cover_id  = $this->resolve_row_cover_id( $collection_slug, $title );
			$has_cover = $cover_id > 0;
			if ( $has_cover ) {
				update_post_meta( $entry_id, '_thumbnail_id', $cover_id );
			}
		}

		return array( $has_icon, $has_cover );
	}

	/**
	 * Resolves the row's seeded icon (if any), downloads the image, and
	 * returns the document-icon meta, or an empty string when there is none.
	 * Needs no post, so it runs before the row exists and its block can go in
	 * the first write. Skips HTTP work for collections that don't grant icons
	 * and for rows whose icon is bundled in `seed-assets/icons/` (the common
	 * case in fresh worktrees). Only rows missing from the bundle pay the
	 * Wikidata + image-download cost.
	 *
	 * @param string $collection_slug Source collection slug.
	 * @param string $title           Row title.
	 */
	private function resolve_row_icon_meta( string $collection_slug, string $title ): string {
		// `--with-real-images` is the real-images mode: skip the bundle for
		// every collection and fetch live instead (Commons portraits for
		// authors/musicians, Open Library / Cover Art Archive covers for
		// books/albums). Without the flag, every row uses the committed
		// bundle.
		if ( ! $this->fetch_real_images ) {
			$bundle_path = $this->bundled_icon_path( $collection_slug, $title );
			if ( null === $bundle_path ) {
				// Default seed is fully offline: if the bundle didn't have a
				// match, don't reach for Wikidata or Picsum. The user opts in
				// to network lookups with `--with-real-images`, or runs
				// `--prefetch-icons` to extend the bundle once.
				return '';
			}
			$icon_meta = $this->serialize_icon_meta(
				array(
					'type'   => 'image',
					'source' => $bundle_path,
				)
			);
			if ( '' !== $icon_meta ) {
				$this->log( sprintf( '  Icon (bundle) resolved for %s.', $title ) );
			}
			return $icon_meta;
		}

		if ( null === $this->image_fetcher ) {
			return '';
		}
		$icon_url = $this->image_fetcher->row_icon_url( $collection_slug, $title );
		if ( null === $icon_url ) {
			return '';
		}
		$icon_meta = $this->serialize_icon_meta(
			array(
				'type' => 'image',
				'url'  => $icon_url,
			)
		);
		if ( '' !== $icon_meta ) {
			$source = $this->image_fetcher->row_icon_source_label( $icon_url );
			$this->log( sprintf( '  Icon (%s) resolved for %s.', $source, $title ) );
		}
		return $icon_meta;
	}

	/**
	 * Returns the absolute path to the bundled icon for a row, or null if
	 * none exists. Bundle filenames are deterministic on `(slug, title)`
	 * (not on URL hash) so the seeder can probe for them without first
	 * resolving Wikidata, which is the whole point of the bundle.
	 *
	 * @param string $collection_slug Source collection slug.
	 * @param string $title           Row title.
	 */
	private function bundled_icon_path( string $collection_slug, string $title ): ?string {
		$icon_collections = array( 'authors', 'musicians', 'books', 'albums' );
		if ( ! in_array( $collection_slug, $icon_collections, true ) ) {
			return null;
		}
		$path = $this->bundle_icon_path( $collection_slug, $title );
		return file_exists( $path ) ? $path : null;
	}

	private function bundle_icon_path( string $collection_slug, string $title ): string {
		$slug = sanitize_title( $collection_slug );
		$key  = sanitize_title( $title );
		return CORTEXT_PATH . 'seed-assets/icons/' . $slug . '-' . $key . '.jpg';
	}

	/**
	 * Resolves the cover attachment for a row, or 0 when it gets none. Uses
	 * the bundled `seed-assets/covers/<slug>-<title-slug>.jpg` when present.
	 * A few album rows also use their bundled album-art icon when there is no
	 * separate cover asset or requested live cover. That gives the seeded
	 * grid a mix of covered and uncovered cards while still working offline.
	 * Needs no post, so it runs before the row exists.
	 *
	 * @param string $collection_slug Source collection slug.
	 * @param string $title           Row title.
	 */
	private function resolve_row_cover_id( string $collection_slug, string $title ): int {
		$slug = sanitize_title( $collection_slug );
		$key  = sanitize_title( $title );
		$path = CORTEXT_PATH . 'seed-assets/covers/' . $slug . '-' . $key . '.jpg';
		if ( file_exists( $path ) ) {
			$cover_id = $this->ensure_attachment_from_path( $path, 'cover-' . $slug . '-' . $key );
			if ( $cover_id > 0 ) {
				$this->log( sprintf( '  Cover (bundle) resolved for %s.', $title ) );
			}
			return $cover_id;
		}

		if ( $this->fetch_real_images && null !== $this->image_fetcher ) {
			$url      = $this->image_fetcher->real_cover_url( $collection_slug, $title );
			$cover_id = null === $url ? 0 : $this->image_fetcher->ensure_attachment_from_url( $url );
			if ( $cover_id > 0 ) {
				$source = $this->image_fetcher->row_icon_source_label( $url );
				$this->log( sprintf( '  Cover (%s) resolved for %s.', $source, $title ) );
				return $cover_id;
			}
		}

		return $this->resolve_album_icon_cover_id( $collection_slug, $title );
	}

	private function resolve_album_icon_cover_id( string $collection_slug, string $title ): int {
		if ( 'albums' !== sanitize_title( $collection_slug ) ) {
			return 0;
		}

		$covered_album_keys = array(
			'abbey-road',
			'the-dark-side-of-the-moon',
			'purple-rain',
			'save-rock-and-roll',
		);
		if ( ! in_array( sanitize_title( $title ), $covered_album_keys, true ) ) {
			return 0;
		}

		$path = $this->bundle_icon_path( $collection_slug, $title );
		if ( ! file_exists( $path ) ) {
			return 0;
		}

		$cover_id = $this->ensure_attachment_from_path( $path );
		if ( $cover_id > 0 ) {
			$this->log( sprintf( '  Cover (album icon bundle) resolved for %s.', $title ) );
		}
		return $cover_id;
	}

	/**
	 * Adds the icon and cover blocks an existing document is missing, saving
	 * only when the content changes. Keeps any edits made to the document.
	 *
	 * @param int  $post_id   Document post ID.
	 * @param bool $has_icon  Whether the document has an icon.
	 * @param bool $has_cover Whether the document has a cover.
	 */
	private function add_missing_identity_blocks( int $post_id, bool $has_icon, bool $has_cover ): void {
		if ( ! $has_icon && ! $has_cover ) {
			return;
		}
		$post = get_post( $post_id );
		if ( ! $post ) {
			return;
		}
		$content = DocumentIdentity::with_identity_blocks( $post->post_content, $has_icon, $has_cover );
		if ( $content === $post->post_content ) {
			return;
		}
		wp_update_post(
			array(
				'ID'           => $post_id,
				'post_content' => wp_slash( $content ),
			)
		);
	}

	/**
	 * Escapes text the way the editor saves it: `&`, `<` and `>` only, so a
	 * seeded block reads as unchanged after its first save in the editor.
	 *
	 * @param string $text Plain text.
	 */
	private function block_text( string $text ): string {
		return str_replace( array( '&#039;', '&quot;' ), array( "'", '"' ), esc_html( $text ) );
	}

	private function heading( string $text, int $level = 2 ): string {
		$level = max( 1, min( 6, $level ) );

		return sprintf(
			"<!-- wp:heading%1\$s -->\n<h%2\$d class=\"wp-block-heading\">%3\$s</h%2\$d>\n<!-- /wp:heading -->",
			2 === $level ? '' : sprintf( ' {"level":%d}', $level ),
			$level,
			$this->block_text( $text )
		);
	}

	private function paragraph( string $text ): string {
		return sprintf(
			"<!-- wp:paragraph -->\n<p>%s</p>\n<!-- /wp:paragraph -->",
			$this->block_text( $text )
		);
	}

	/**
	 * Builds a Gutenberg list block.
	 *
	 * @param string[] $items List item text.
	 * @param bool     $ordered Whether to render an ordered list.
	 */
	private function list_block( array $items, bool $ordered = false ): string {
		$tag      = $ordered ? 'ol' : 'ul';
		$attrs    = $ordered ? ' {"ordered":true}' : '';
		$children = array();

		foreach ( $items as $item ) {
			$children[] = sprintf(
				"<!-- wp:list-item -->\n<li>%s</li>\n<!-- /wp:list-item -->",
				$this->block_text( $item )
			);
		}

		return sprintf(
			"<!-- wp:list%1\$s -->\n<%2\$s class=\"wp-block-list\">%3\$s</%2\$s>\n<!-- /wp:list -->",
			$attrs,
			$tag,
			implode( "\n\n", $children )
		);
	}

	/**
	 * Builds a to-do list: a list with `toDo`, holding list items with a
	 * `checked` attribute.
	 *
	 * @param array<string,bool> $items Whether each item is ticked, keyed by its text.
	 */
	private function to_do_list( array $items ): string {
		$children = array();

		foreach ( $items as $text => $checked ) {
			$children[] = sprintf(
				"<!-- wp:list-item {\"checked\":%1\$s} -->\n<li>%2\$s</li>\n<!-- /wp:list-item -->",
				$checked ? 'true' : 'false',
				$this->block_text( (string) $text )
			);
		}

		return "<!-- wp:list {\"toDo\":true} -->\n<ul class=\"wp-block-list\">" . implode( "\n\n", $children ) . "</ul>\n<!-- /wp:list -->";
	}

	private function quote_block( string $text ): string {
		return sprintf(
			"<!-- wp:quote -->\n<blockquote class=\"wp-block-quote\"><!-- wp:paragraph -->\n<p>%s</p>\n<!-- /wp:paragraph --></blockquote>\n<!-- /wp:quote -->",
			$this->block_text( $text )
		);
	}

	/**
	 * Builds data-view overrides from property titles, so page specs can say
	 * "group by Status" instead of carrying field IDs.
	 *
	 * @param int                 $collection_id Collection the view shows.
	 * @param array<string,mixed> $spec          Any of `groupBy` (title),
	 *                                           `sort` ([title, direction]),
	 *                                           `filters` (title => [operator, value]),
	 *                                           `calculations` (title => calculation),
	 *                                           `board` (`groupBy` title, optional
	 *                                           `statusColumns` and `cards` titles).
	 * @return array<string,mixed>
	 */
	private function view_with( int $collection_id, array $spec ): array {
		$fields = $this->attached_fields_by_title( $collection_id );
		$id     = static fn( string $title ): string => 'field-' . (int) ( $fields[ $title ] ?? 0 );
		$view   = array();

		if ( isset( $spec['board'] ) ) {
			$board = array( 'groupField' => $id( $spec['board']['groupBy'] ) );
			if ( isset( $spec['board']['statusColumns'] ) ) {
				$board['statusColumns'] = $spec['board']['statusColumns'];
			}
			$view['type']         = 'board';
			$view['layoutByType'] = array( 'board' => $board );
			$view['fieldsByType'] = array(
				'board' => array_map( $id, $spec['board']['cards'] ?? array() ),
			);
		}

		if ( isset( $spec['groupBy'] ) ) {
			$view['groupBy'] = array(
				'field'     => $id( $spec['groupBy'] ),
				'direction' => 'asc',
			);
		}
		if ( isset( $spec['sort'] ) ) {
			$view['sort'] = array(
				'field'     => $id( $spec['sort'][0] ),
				'direction' => $spec['sort'][1],
			);
		}
		foreach ( $spec['filters'] ?? array() as $title => $filter ) {
			$view['filters'][] = array(
				'field'    => $id( $title ),
				'operator' => $filter[0],
				'value'    => $filter[1],
			);
		}
		foreach ( $spec['calculations'] ?? array() as $title => $calculation ) {
			$view['calculations'][ $id( $title ) ] = $calculation;
		}

		return $view;
	}

	/**
	 * A mention of a page outside Cortext, in the markup the editor saves.
	 *
	 * @param string $url   Linked page.
	 * @param string $title Page title.
	 * @param string $icon  Site icon.
	 */
	private function link_mention_anchor( string $url, string $title, string $icon ): string {
		return sprintf(
			'<a class="%s" href="%s" %s="%s">%s</a>',
			Mention::LINK_CLASS,
			esc_url( $url ),
			Mention::LINK_ICON_ATTRIBUTE,
			esc_url( $icon ),
			esc_html( $title )
		);
	}

	/**
	 * An `@` mention of a document, in the markup the editor saves.
	 *
	 * @param int    $id    Document ID.
	 * @param string $title Title to show.
	 */
	private function mention_anchor( int $id, string $title ): string {
		return sprintf(
			'<a class="cortext-mention" data-crtxt-mention="%d" href="%s">%s</a>',
			$id,
			esc_url( (string) get_permalink( $id ) ),
			esc_html( $title )
		);
	}

	/**
	 * Builds a paragraph that links sample rows with `@` mentions. Each `%s`
	 * in the text is replaced by the next mention.
	 *
	 * @param string                              $text    Text with one `%s` per mention.
	 * @param array<int,array{0:string,1:string}> $targets Pairs of collection slug and row title.
	 */
	private function mention_paragraph( string $text, array $targets ): string {
		$mentions = array();
		foreach ( $targets as list( $slug, $title ) ) {
			$id         = $this->entry_id_by_title( $slug, $title );
			$mentions[] = $id > 0 ? $this->mention_anchor( $id, $title ) : esc_html( $title );
		}

		return sprintf(
			"<!-- wp:paragraph -->\n<p>%s</p>\n<!-- /wp:paragraph -->",
			vsprintf( $this->block_text( $text ), $mentions )
		);
	}

	/**
	 * Builds a paragraph with an `@` mention of a person in place of its `%s`,
	 * or "the team" when there is no such user.
	 *
	 * @param string $text    Text with one `%s` for the mention.
	 * @param int    $user_id User to mention.
	 */
	private function person_mention_paragraph( string $text, int $user_id ): string {
		$user    = get_userdata( $user_id );
		$mention = $user
			? sprintf(
				'<span class="%1$s" %2$s="%3$d">%4$s</span>',
				Mention::PERSON_CLASS,
				Mention::PERSON_ATTRIBUTE,
				$user_id,
				esc_html( $user->display_name )
			)
			: 'the team';

		return sprintf(
			"<!-- wp:paragraph -->\n<p>%s</p>\n<!-- /wp:paragraph -->",
			sprintf( $this->block_text( $text ), $mention )
		);
	}

	/**
	 * Builds a columns block with one column per item of inner block markup.
	 *
	 * @param string[] $columns Inner block markup for each column.
	 */
	private function columns_block( array $columns ): string {
		$inner = '';
		foreach ( $columns as $column ) {
			$inner .= '<!-- wp:column --><div class="wp-block-column">' . $column . '</div><!-- /wp:column -->';
		}

		return '<!-- wp:columns --><div class="wp-block-columns">' . $inner . '</div><!-- /wp:columns -->';
	}

	/**
	 * Builds a details block that opens to show its inner blocks.
	 *
	 * @param string $summary Text of the summary that stays visible.
	 * @param string $inner   Inner block markup.
	 */
	private function details_block( string $summary, string $inner ): string {
		return sprintf(
			'<!-- wp:details --><details class="wp-block-details"><summary>%s</summary>%s</details><!-- /wp:details -->',
			esc_html( $summary ),
			$inner
		);
	}

	/**
	 * Builds a callout block. The PHP render adds the box and icon, so the
	 * saved markup is only the inner blocks.
	 *
	 * @param string $inner      Inner block markup.
	 * @param array  $icon       Icon value, as the callout's `icon` attribute.
	 * @param string $background Background color slug from the callout palette.
	 */
	private function callout_block( string $inner, array $icon, string $background ): string {
		return sprintf(
			'<!-- wp:cortext/callout %1$s -->%2$s<!-- /wp:cortext/callout -->',
			wp_json_encode(
				array(
					'icon'            => $icon,
					'backgroundColor' => $background,
				),
				JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
			),
			$inner
		);
	}

	/**
	 * A bookmark card with its details already stored, as the editor saves
	 * them after loading the page. The site name follows the editor's rule:
	 * the hostname without `www.`.
	 *
	 * @param string               $url     Link the card points to.
	 * @param array<string,string> $details Title, description, image and icon.
	 */
	private function bookmark_block( string $url, array $details ): string {
		$host = (string) wp_parse_url( $url, PHP_URL_HOST );

		return sprintf(
			'<!-- wp:cortext/bookmark %s /-->',
			wp_json_encode(
				array_merge(
					array( 'url' => $url ),
					$details,
					array( 'siteName' => preg_replace( '/^www\./', '', $host ) )
				),
				JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
			)
		);
	}

	private function separator_block(): string {
		return '<!-- wp:separator --><hr class="wp-block-separator has-alpha-channel-opacity"/><!-- /wp:separator -->';
	}

	/**
	 * Builds a realistic body for a sample row.
	 *
	 * @param array<string,mixed> $spec  Collection spec.
	 * @param array<string,mixed> $entry Row values.
	 */
	private function entry_content( array $spec, array $entry ): string {
		if ( isset( $entry['body'] ) ) {
			return $this->page_content( $entry['body'] );
		}

		$slug  = (string) ( $spec['slug'] ?? '' );
		$title = (string) ( $entry['title'] ?? 'Untitled' );
		$notes = isset( $entry['Notes'] ) ? trim( (string) $entry['Notes'] ) : '';

		$blocks = array(
			$this->paragraph( $this->entry_intro( $slug, $title ) ),
		);

		if ( '' !== $notes ) {
			$blocks[] = $this->quote_block( $notes );
		}

		$items = $this->entry_summary_items( $entry );
		if ( $items ) {
			$blocks[] = $this->heading( $this->entry_summary_heading( $slug ), 2 );
			$blocks[] = $this->list_block( $items );
		}

		$followup = $this->entry_followup( $slug );
		if ( '' !== $followup ) {
			$blocks[] = $this->separator_block();
			$blocks[] = $this->paragraph( $followup );
		}

		return $this->page_content( $blocks );
	}

	private function entry_intro( string $slug, string $title ): string {
		return match ( $slug ) {
				'authors'    => "{$title} is an author profile with a few notes for browsing the library.",
				'publishers' => "{$title} gives the library a publisher record, so books can link to an imprint instead of repeating text.",
				'books'      => "{$title} keeps the reading notes, catalog fields, author, and publisher in one place.",
				'musicians'  => "{$title} is an artist profile connected to albums and release summaries.",
				'labels'     => "{$title} gives albums a label home and makes catalog browsing easier.",
				'albums'     => "{$title} collects release details, track links, and a quick summary of the songs.",
				'tracks'     => "{$title} keeps a short listening note and its album link.",
				'people'     => "{$title} has the work tied to this person: assignments, owned projects, and a few profile details.",
				'projects'   => "{$title} gathers the status, owner, dates, and tasks in one place.",
				'tasks'      => "{$title} has the details a teammate would need before opening the work.",
				default      => "{$title} has a short note and a few fields to make the row worth opening.",
		};
	}

	private function entry_summary_heading( string $slug ): string {
		return match ( $slug ) {
			'authors', 'musicians', 'people' => 'Profile',
			'books'                         => 'Reading state',
			'publishers', 'labels'          => 'Catalog role',
			'albums', 'tracks'              => 'Listening notes',
			'projects', 'tasks'             => 'Working notes',
			default                         => 'Details',
		};
	}

	/**
	 * Returns human-readable row field summaries.
	 *
	 * @param array<string,mixed> $entry Row values.
	 * @return string[]
	 */
	private function entry_summary_items( array $entry ): array {
		$items = array();
		foreach ( $entry as $field => $value ) {
			if ( in_array( $field, array( 'title', 'icon', 'Notes', 'Website', 'URL', 'Project URL' ), true ) ) {
				continue;
			}

			$formatted = $this->entry_value_label( $value );
			if ( '' === $formatted ) {
				continue;
			}

			$items[] = "{$field}: {$formatted}";
		}
		return array_slice( $items, 0, 6 );
	}

	/**
	 * Formats a sample row field for body text.
	 *
	 * @param mixed $value Field value.
	 */
	private function entry_value_label( $value ): string {
		if ( is_bool( $value ) ) {
			return $value ? 'Yes' : 'No';
		}
		if ( is_array( $value ) ) {
			$values = array_filter(
				array_map(
					static fn( $item ): string => trim( (string) $item ),
					$value
				)
			);
			return implode( ', ', $values );
		}
		return trim( (string) $value );
	}

	private function entry_followup( string $slug ): string {
		return match ( $slug ) {
			'authors'    => 'Open the Books relation from this row to inspect the connected titles and the rollups derived from them.',
			'publishers' => 'Use this row to check reverse catalog chips, publisher rollups, and table cells with mixed text lengths.',
			'books'      => 'This row is useful for testing title editing, relation chips, select values, numeric ratings, and row page body autosave.',
			'musicians'  => 'The related albums provide enough surface area to inspect artist rollups and move between records from relation chips.',
			'labels'     => 'The label catalog makes reverse relations feel meaningful even when the row itself is mostly metadata.',
			'albums'     => 'Open related tracks to compare this album body with the track-level notes and runtime rollups.',
			'tracks'     => 'This short row body keeps track records lightweight while still making full-page row editing visible.',
			'people'     => 'Assignments and owned projects make this a good row for testing people lookups from several relation fields.',
			'projects'   => 'The linked tasks drive the rollups on this row, so it is a compact test case for project dashboards.',
			'tasks'      => 'Use this task body for row-detail editing checks alongside status, due date, effort, and assignment fields.',
			default      => '',
		};
	}

	/**
	 * Gives the Books collection's own page more views: its table, a shelf of
	 * covers and its books grouped by length, and Meetings a view grouped by
	 * month.
	 *
	 * @param array<string, int> $collection_ids Seeded collection IDs by slug.
	 */
	private function seed_collection_views( array $collection_ids ): void {
		$books_id = $collection_ids['books'] ?? 0;
		if ( $books_id > 0 ) {
			$view_config = $this->data_view_config(
				$books_id,
				array(
					array( 'title' => 'All books' ),
					array(
						'title' => 'Shelf',
						'view'  => array(
							'type'         => 'grid',
							'mediaField'   => 'cover',
							'fieldsByType' => array(
								'grid' => $this->data_view_field_ids_by_titles(
									$books_id,
									array( 'Year', 'Genre', 'Rating' )
								),
							),
						),
					),
					array(
						'title' => 'By length',
						'view'  => array(
							'groupBy' => array(
								'field'     => $this->data_view_field_ids_by_titles( $books_id, array( 'Pages' ) )[0] ?? '',
								'direction' => 'asc',
								'range'     => array(
									'start' => 0,
									'end'   => 1000,
									'size'  => 250,
								),
							),
						),
					),
				)
			);
			ViewConfig::save( $books_id, ViewConfig::normalize( $view_config, false ) );
		}

		$meetings_id = $collection_ids['meetings'] ?? 0;
		if ( $meetings_id > 0 ) {
			$date        = $this->data_view_field_ids_by_titles( $meetings_id, array( 'Date' ) )[0] ?? '';
			$view_config = $this->data_view_config(
				$meetings_id,
				array(
					array( 'title' => 'All meetings' ),
					array(
						'title' => 'By month',
						'view'  => array(
							'groupBy' => array(
								'field'       => $date,
								'direction'   => 'desc',
								'granularity' => 'month',
							),
						),
					),
				)
			);
			ViewConfig::save( $meetings_id, ViewConfig::normalize( $view_config, false ) );
		}
	}

	/**
	 * Data-view block markup with one named view built from `$view_overrides`,
	 * plus any `$more_views`, each an array with a `title` and its own `view`
	 * overrides.
	 *
	 * @param int   $collection_id  Collection document ID.
	 * @param array $view_overrides Overrides for the first view.
	 * @param array $more_views     Extra named views.
	 */
	private function data_view_block( int $collection_id, array $view_overrides = array(), array $more_views = array() ): string {
		if ( $collection_id <= 0 ) {
			return '';
		}

		$attributes = array_merge(
			array( 'collectionId' => $collection_id ),
			$this->data_view_config(
				$collection_id,
				array_merge(
					array( array( 'view' => $view_overrides ) ),
					$more_views
				)
			)
		);

		return sprintf(
			'<!-- wp:cortext/data-view %s /-->',
			wp_json_encode( $attributes )
		);
	}

	/**
	 * Named views config, shaped like the collection views endpoint payload.
	 * Visitors and anyone opening it for the first time open on the first view.
	 * A view without a `title` is named after its layout.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $views         Each an array with an optional `title` and `view` overrides.
	 */
	private function data_view_config( int $collection_id, array $views ): array {
		$view_list = array();
		foreach ( array_values( $views ) as $index => $named_view ) {
			$view        = $this->data_view_view( $collection_id, $named_view['view'] ?? array() );
			$view_list[] = array(
				'slug'  => 0 === $index ? 'default' : 'view-' . $index,
				'title' => $named_view['title'] ?? ViewConfig::layout_title( $view['type'] ),
				'view'  => $view,
			);
		}

		return array(
			'view_list' => $view_list,
		);
	}

	private function data_view_view( int $collection_id, array $view_overrides ): array {
		$styles = $this->data_view_layout_styles( $collection_id );

		$view = array(
			'type'          => 'table',
			'fields'        => array(),
			'sort'          => null,
			'filters'       => array(),
			'calculations'  => array(),
			'perPage'       => 25,
			'layout'        => array(
				'density' => 'compact',
			),
			'layoutByType'  => array(
				'table' => array(
					'density' => 'compact',
				),
				'grid'  => array(),
				'list'  => array(),
				'board' => array(),
			),
			'fieldsByType'  => array(
				'grid'  => array(),
				'list'  => array(),
				'board' => array(),
			),
			'rowDetailMode' => 'side',
		);

		if ( $styles ) {
			$view['layout']['styles']                = $styles;
			$view['layoutByType']['table']['styles'] = $styles;
		}

		if ( $view_overrides ) {
			$layout_by_type_overrides = isset( $view_overrides['layoutByType'] ) && is_array( $view_overrides['layoutByType'] )
				? $view_overrides['layoutByType']
				: array();
			$fields_by_type_overrides = isset( $view_overrides['fieldsByType'] ) && is_array( $view_overrides['fieldsByType'] )
				? $view_overrides['fieldsByType']
				: array();
			unset( $view_overrides['layoutByType'], $view_overrides['fieldsByType'] );

			$view = array_merge( $view, $view_overrides );
			if ( $layout_by_type_overrides ) {
				$view['layoutByType'] = array_replace( $view['layoutByType'], $layout_by_type_overrides );
			}
			if ( $fields_by_type_overrides ) {
				$view['fieldsByType'] = array_replace( $view['fieldsByType'], $fields_by_type_overrides );
			}
		}

		$type = 'table';
		if ( isset( $view['type'] ) && in_array( $view['type'], array( 'table', 'grid', 'list', 'board' ), true ) ) {
			$type = $view['type'];
		}

		$view['type'] = $type;

		if ( ! isset( $view['layoutByType'][ $type ] ) || ! is_array( $view['layoutByType'][ $type ] ) ) {
			$view['layoutByType'][ $type ] = array();
		}
		$view['layout'] = $view['layoutByType'][ $type ];

		if ( in_array( $type, array( 'grid', 'board' ), true ) && empty( $view['mediaField'] ) ) {
			$view['mediaField'] = 'cover';
		}

		// The current page is not part of a saved view.
		unset( $view['page'] );

		return $view;
	}

	/**
	 * Returns the card preview id for a files property, so a grid shows the
	 * property's first image. Falls back to the cover when it is missing.
	 *
	 * @param int    $collection_id Collection post ID.
	 * @param string $title         Files property title.
	 */
	private function files_preview_field_id( int $collection_id, string $title ): string {
		$field_ids = $this->data_view_field_ids_by_titles( $collection_id, array( $title ) );
		return isset( $field_ids[0] ) ? 'preview-' . $field_ids[0] : 'cover';
	}

	/**
	 * Returns DataViews field ids for visible list/grid fields by seeded title.
	 *
	 * @param int      $collection_id Collection post ID.
	 * @param string[] $titles        Field titles, in display order.
	 * @return string[]
	 */
	private function data_view_field_ids_by_titles( int $collection_id, array $titles ): array {
		if ( $collection_id <= 0 ) {
			return array();
		}

		$by_title = $this->attached_fields_by_title( $collection_id );
		$ids      = array();
		foreach ( $titles as $title ) {
			$title = (string) $title;
			if ( isset( $by_title[ $title ] ) ) {
				$ids[] = 'field-' . (int) $by_title[ $title ];
			}
		}

		return array_values( array_unique( $ids ) );
	}

	/**
	 * Builds default table column widths for seeded data-view blocks.
	 *
	 * Heuristics use field title and type cues so sample collections paint with
	 * comfortable widths out of the box (Title 260, Notes 360,
	 * pluralized relations 280, rollups by aggregator family, etc). Lives in
	 * the seeder because it is sample presentation, not part of the document
	 * model.
	 *
	 * @param int $collection_id Collection ID.
	 * @return array<string,array{width:int,minWidth:int,maxWidth:int}>
	 */
	private function data_view_layout_styles( int $collection_id ): array {
		$styles = array(
			'title' => $this->data_view_width_style( 'Title', 'title' ),
		);

		foreach ( get_post_meta( $collection_id, 'cortext_fields', false ) as $field_id ) {
			$field_id = (int) $field_id;
			$field    = get_post( $field_id );
			if ( ! $field || Field::POST_TYPE !== $field->post_type ) {
				continue;
			}

			$type                          = (string) get_post_meta( $field_id, 'type', true );
			$styles[ "field-{$field_id}" ] = $this->data_view_width_style(
				$field->post_title,
				'' !== $type ? $type : 'text'
			);
		}

		return $styles;
	}

	/**
	 * Returns a persisted DataViews width style for one seeded column.
	 *
	 * @param string $field_title Field title.
	 * @param string $field_type Field type.
	 * @return array{width:int,minWidth:int,maxWidth:int}
	 */
	private function data_view_width_style( string $field_title, string $field_type ): array {
		$width     = $this->data_view_column_width( $field_title, $field_type );
		$min_width = match ( $field_type ) {
			'title'             => 80,
			'date', 'datetime'  => 64,
			default             => 32,
		};

		return array(
			'width'    => $width,
			'minWidth' => $min_width,
			'maxWidth' => $width,
		);
	}

	private function data_view_column_width( string $field_title, string $field_type ): int {
		$title = strtolower( $field_title );

		if ( 'title' === $field_type ) {
			return 260;
		}
		if ( str_contains( $title, 'notes' ) ) {
			return 360;
		}
		if ( str_contains( $title, 'website' ) || str_contains( $title, 'url' ) ) {
			return 260;
		}

		if ( 'relation' === $field_type ) {
			return str_ends_with( $title, 's' ) ? 280 : 220;
		}

		if ( 'rollup' === $field_type ) {
			if ( str_contains( $title, 'count' ) ) {
				return 112;
			}
			if ( str_contains( $title, 'genres' ) || str_contains( $title, 'statuses' ) || str_contains( $title, 'moods' ) ) {
				return 240;
			}
			if ( str_contains( $title, 'latest' ) || str_contains( $title, 'range' ) ) {
				return 160;
			}
			return 180;
		}

		return match ( $field_type ) {
			'checkbox'    => 76,
			'number'      => 96,
			'date',
			'datetime'    => 128,
			'select'      => 152,
			'multiselect' => 220,
			'files'       => 152,
			'person'      => 180,
			'email',
			'phone',
			'url'         => 260,
			default       => 'country' === $title ? 152 : 200,
		};
	}

	private function seed_collection( array $spec ): int {
		$slug = $spec['slug'];

		// 1. Find or create collection. `get_posts` defaults to `post_status:
		// publish`, but our seeded collections are private; without an
		// explicit status the lookup never matches and re-running the
		// seeder accumulates duplicate collections sharing a slug.
		$existing = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => self::SEED_LOOKUP_POST_STATUSES,
				// phpcs:ignore WordPress.DB.SlowDBQuery
				'meta_key'    => 'cortext_seed_slug',
				// phpcs:ignore WordPress.DB.SlowDBQuery
				'meta_value'  => $slug,
				'numberposts' => 1,
			)
		);

		if ( $existing ) {
			$collection_id = $existing[0]->ID;
			$this->log( "Collection '{$spec['title']}' already exists (ID {$collection_id})." );
		} else {
			$collection_id = wp_insert_post(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_title'  => $spec['title'],
					'post_status' => 'private',
				),
				true
			);

			if ( is_wp_error( $collection_id ) ) {
				$this->error( "Failed to create collection '{$spec['title']}': " . $collection_id->get_error_message() );
			}

			update_post_meta( $collection_id, 'cortext_seed_slug', $slug );
			$this->log( "Created collection '{$spec['title']}' (ID {$collection_id})." );
		}

		// 2. Give the collection its singular name, icon and cover, keeping any
		// it already has.
		if ( isset( self::SINGULAR_NAMES[ $slug ] ) && ! metadata_exists( 'post', (int) $collection_id, Document::SINGULAR_NAME_META ) ) {
			update_post_meta( (int) $collection_id, Document::SINGULAR_NAME_META, self::SINGULAR_NAMES[ $slug ] );
		}
		if ( ! empty( $spec['icon'] ) && ! metadata_exists( 'post', (int) $collection_id, DocumentIdentity::META_KEY ) ) {
			$icon_meta = $this->serialize_icon_meta( $spec['icon'] );
			if ( '' !== $icon_meta ) {
				update_post_meta( (int) $collection_id, DocumentIdentity::META_KEY, $icon_meta );
			}
		}
		if ( ! empty( $spec['cover'] ) && ! has_post_thumbnail( (int) $collection_id ) ) {
			$cover_id = $this->ensure_attachment_from_path( $spec['cover'] );
			if ( $cover_id > 0 ) {
				update_post_meta( (int) $collection_id, '_thumbnail_id', $cover_id );
			}
		}
		$icon_value = (string) get_post_meta( (int) $collection_id, DocumentIdentity::META_KEY, true );
		$this->add_missing_identity_blocks( (int) $collection_id, '' !== $icon_value, has_post_thumbnail( (int) $collection_id ) );

		// 3. Find or create fields, attach to collection.
		$existing_field_ids = get_post_meta( $collection_id, 'cortext_fields', false );
		$field_ids          = array();
		$field_types        = array();
		$fields             = $spec['fields'];

		foreach ( $fields as $title => $config ) {
			$type          = is_array( $config ) ? $config['type'] : $config;
			$options       = is_array( $config ) && isset( $config['options'] ) ? $config['options'] : null;
			$number_format = is_array( $config ) && isset( $config['number_format'] ) ? $config['number_format'] : null;
			$is_status     = is_array( $config ) && ! empty( $config['status_groups'] );

			$field_types[ $title ] = $type;

			$found = $this->find_attached_field( $title, $existing_field_ids );

			if ( $found ) {
				update_post_meta( $found, 'type', $type );
				if ( null !== $options ) {
					update_post_meta( $found, 'options', wp_slash( MetaJson::encode( $options ) ) );
				} else {
					delete_post_meta( $found, 'options' );
				}
				if ( null !== $number_format ) {
					update_post_meta( $found, 'number_format', wp_slash( MetaJson::encode( $number_format ) ) );
				} else {
					delete_post_meta( $found, 'number_format' );
				}
				if ( $is_status ) {
					update_post_meta( $found, OptionGroups::META_KEY, '1' );
				} else {
					delete_post_meta( $found, OptionGroups::META_KEY );
				}
				$field_ids[ $title ] = $found;
				$this->log( "Field '{$title}' already exists (ID {$found}); refreshed seed metadata." );
				continue;
			}

			$field_id = wp_insert_post(
				array(
					'post_type'   => Field::POST_TYPE,
					'post_title'  => $title,
					'post_status' => 'private',
				),
				true
			);

			if ( is_wp_error( $field_id ) ) {
				$this->error( "Failed to create field '{$title}': " . $field_id->get_error_message() );
			}

			update_post_meta( $field_id, 'type', $type );
			if ( null !== $options ) {
				update_post_meta( $field_id, 'options', wp_slash( MetaJson::encode( $options ) ) );
			}
			if ( null !== $number_format ) {
				update_post_meta( $field_id, 'number_format', wp_slash( MetaJson::encode( $number_format ) ) );
			}
			if ( $is_status ) {
				update_post_meta( $field_id, OptionGroups::META_KEY, '1' );
			}
			add_post_meta( $collection_id, 'cortext_fields', $field_id );
			$field_ids[ $title ] = $field_id;
			$this->log( "Created field '{$title}' (ID {$field_id}, type: {$type})." );
		}

		foreach ( $field_ids as $title => $field_id ) {
			$type = $field_types[ $title ];
			register_post_meta(
				Document::POST_TYPE,
				"field-{$field_id}",
				array(
					'type'         => \Cortext\Fields\FieldTypeRegistry::wp_meta_type( $type ),
					'single'       => ! in_array( $type, array( 'multiselect', 'files', 'person' ), true ),
					'show_in_rest' => true,
				)
			);
		}

		// 5. Insert entries that don't already exist (matched by title).
		$collection_term_id = Relations::trait_term_id_for_collection( (int) $collection_id );
		$existing_entries   = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
				'tax_query'   => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => array( $collection_term_id ),
					),
				),
			)
		);

		$existing_entries_by_title = array();
		foreach ( $existing_entries as $entry_id ) {
			$existing_entry = get_post( (int) $entry_id );
			if ( $existing_entry ) {
				$existing_entries_by_title[ $existing_entry->post_title ] = (int) $entry_id;
			}
		}

		foreach ( $spec['entries'] as $entry ) {
			$entry_title       = (string) $entry['title'];
			$existing_entry_id = (int) ( $existing_entries_by_title[ $entry_title ] ?? 0 );

			$entry_content = $this->entry_content( $spec, $entry );
			if ( $existing_entry_id > 0 ) {
				list( $has_icon, $has_cover ) = $this->apply_missing_row_identity( $existing_entry_id, $spec['slug'], $entry_title );
				DocumentPlacement::place_outside_tree( $existing_entry_id );
				$this->update_entry_content( $existing_entry_id, $entry_content, $has_icon, $has_cover );
				$this->archive_seeded_descendant_if_needed(
					$existing_entry_id,
					(int) $collection_id,
					ArchiveCascade::COLLECTION_MARKER_META
				);
				$this->log( "Entry '{$entry_title}' already exists. Skipping." );
				continue;
			}

			// Resolve the icon and cover before the row exists so its content
			// carries their blocks from the first write.
			$icon_meta = $this->resolve_row_icon_meta( $spec['slug'], $entry_title );
			$cover_id  = $this->resolve_row_cover_id( $spec['slug'], $entry_title );
			$entry_id  = wp_insert_post(
				array(
					'post_type'    => Document::POST_TYPE,
					'post_title'   => $entry_title,
					'post_status'  => 'private',
					'post_content' => DocumentIdentity::with_identity_blocks( $entry_content, '' !== $icon_meta, $cover_id > 0 ),
				),
				true
			);

			if ( is_wp_error( $entry_id ) ) {
				$this->error( "Failed to create entry '{$entry_title}': " . $entry_id->get_error_message() );
			}

			$trait_term_id = Relations::trait_term_id_for_collection( (int) $collection_id );
			if ( $trait_term_id > 0 ) {
				wp_set_object_terms( (int) $entry_id, array( $trait_term_id ), TraitTaxonomy::TAXONOMY );
				DocumentPlacement::place_outside_tree( (int) $entry_id );
			}

			update_post_meta( (int) $entry_id, '_cortext_seed_entry_content_version', self::ENTRY_CONTENT_VERSION );
			if ( '' !== $icon_meta ) {
				update_post_meta( (int) $entry_id, DocumentIdentity::META_KEY, $icon_meta );
			}
			if ( $cover_id > 0 ) {
				update_post_meta( (int) $entry_id, '_thumbnail_id', $cover_id );
			}

			$this->write_entry_field_values( (int) $entry_id, $entry, $field_ids, $field_types );
			$this->archive_seeded_descendant_if_needed(
				(int) $entry_id,
				(int) $collection_id,
				ArchiveCascade::COLLECTION_MARKER_META
			);

			$this->log( "Created entry '{$entry_title}' (ID {$entry_id})." );
		}

		return (int) $collection_id;
	}

	/**
	 * Writes a row's values for a collection's fields. Fields the entry does
	 * not mention are left alone.
	 *
	 * @param int                  $entry_id    Row post ID.
	 * @param array<string,mixed>  $entry       Values keyed by field title.
	 * @param array<string,int>    $field_ids   Field IDs keyed by field title.
	 * @param array<string,string> $field_types Field types keyed by field title.
	 */
	private function write_entry_field_values( int $entry_id, array $entry, array $field_ids, array $field_types ): void {
		foreach ( $field_ids as $field_name => $field_id ) {
			if ( ! array_key_exists( $field_name, $entry ) ) {
				continue;
			}

			$value = $entry[ $field_name ];
			if ( 'multiselect' === $field_types[ $field_name ] && is_array( $value ) ) {
				foreach ( $value as $item ) {
					add_post_meta( $entry_id, "field-{$field_id}", $item );
				}
				continue;
			}

			if ( 'person' === $field_types[ $field_name ] && is_array( $value ) ) {
				foreach ( $value['users'] ?? array() as $user_id ) {
					add_post_meta( $entry_id, "field-{$field_id}", (int) $user_id );
				}
				$guests = PersonGuests::normalize( $value['guests'] ?? array() );
				if ( '' !== $guests ) {
					update_post_meta( $entry_id, PersonGuests::key( $field_id ), wp_slash( $guests ) );
				}
				continue;
			}

			if ( PlaceValue::TYPE === $field_types[ $field_name ] ) {
				update_post_meta( $entry_id, PlaceValue::coords_key( $field_id ), $value['coords'] );
				$value = $value['name'];
			}

			// Fields created in this run have no registered meta yet, so the
			// sanitize callback that normalizes dates and stores datetimes in
			// UTC doesn't run.
			if ( in_array( $field_types[ $field_name ], array( 'date', 'datetime' ), true ) ) {
				$value = DateValue::normalize( $value, $field_types[ $field_name ] );
			}

			update_post_meta( $entry_id, "field-{$field_id}", $value );
		}
	}

	/**
	 * Adds shared rows to their other collections and writes the values those
	 * collections ask for. The row joins first and gets its values second: the
	 * field-value index reads a row's traits to find which collection owns a
	 * field, so values written before joining would not be indexed there.
	 *
	 * A row keeps any value it already has, so running the seeder again changes
	 * nothing. That includes a row taken out of a collection and added back:
	 * leaving a collection keeps the row's values for it.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_shared_traits( array $collection_ids ): void {
		$documents = new Documents();

		foreach ( $this->seeded_shared_trait_rows() as $row ) {
			$entry_id = $this->entry_id_by_title( $row['slug'], $row['title'] );
			if ( $entry_id < 1 ) {
				$this->warning( "Could not share missing row '{$row['title']}'." );
				continue;
			}

			foreach ( $row['traits'] as $trait_slug => $values ) {
				$collection_id = (int) ( $collection_ids[ $trait_slug ] ?? 0 );
				if ( $collection_id < 1 || Relations::document_belongs_to_collection( $entry_id, $collection_id ) ) {
					continue;
				}

				$joined = $documents->set_memberships(
					$entry_id,
					array_merge( $documents->membership_ids( $entry_id ), array( $collection_id ) )
				);
				if ( is_wp_error( $joined ) ) {
					$this->warning(
						sprintf(
							"Could not add '%s' to '%s': %s",
							$row['title'],
							$trait_slug,
							$joined->get_error_message()
						)
					);
					continue;
				}

				$field_ids   = array_filter(
					$this->attached_fields_by_title( $collection_id ),
					static fn( int $field_id ): bool => ! metadata_exists( 'post', $entry_id, "field-{$field_id}" )
				);
				$field_types = array();
				foreach ( $field_ids as $field_title => $field_id ) {
					$field_types[ $field_title ] = (string) get_post_meta( $field_id, 'type', true );
				}
				$this->write_entry_field_values( $entry_id, $values, $field_ids, $field_types );

				$this->log( "Added '{$row['title']}' to '{$trait_slug}'." );
			}
		}
	}

	/**
	 * Makes each sample collection in `KIND_OF` a kind of the other one, then
	 * brings its documents into that collection the way the "Kind of" setting
	 * does, in batches. A collection someone already linked keeps its link,
	 * and no link is made to an archived collection or one that would loop
	 * back. Running again picks up any documents still missing.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_kind_of_links( array $collection_ids ): void {
		$documents = new Documents();

		foreach ( self::KIND_OF as $slug => $parent_slug ) {
			$collection_id = (int) ( $collection_ids[ $slug ] ?? 0 );
			$parent_id     = (int) ( $collection_ids[ $parent_slug ] ?? 0 );
			if ( $collection_id < 1 || $parent_id < 1 ) {
				continue;
			}

			if ( ! metadata_exists( 'post', $collection_id, TraitHierarchy::META_KEY ) ) {
				if ( ! Documents::is_live_status( (string) get_post_status( $parent_id ) ) ) {
					$this->warning( "Could not make '{$slug}' a kind of '{$parent_slug}': '{$parent_slug}' is archived." );
					continue;
				}
				if ( TraitHierarchy::would_cycle( $collection_id, $parent_id ) ) {
					$this->warning( "Could not make '{$slug}' a kind of '{$parent_slug}': '{$parent_slug}' is already a kind of '{$slug}'." );
					continue;
				}
				TraitHierarchy::set_parents( $collection_id, array( $parent_id ) );
				$this->log( "Made '{$slug}' a kind of '{$parent_slug}'." );
			}

			do {
				$remaining = $documents->close_memberships( $collection_id, Documents::KIND_OF_BATCH_SIZE );
			} while ( is_int( $remaining ) && $remaining > 0 );

			if ( is_wp_error( $remaining ) ) {
				$this->warning( "Could not bring every '{$slug}' document into what it is a kind of: " . $remaining->get_error_message() );
			}
		}
	}

	/**
	 * Adds formula properties to the samples: Books label each book a long or
	 * short read from its page count, Authors list their genres in a line
	 * and their books over 350 pages, Meetings show when each one starts
	 * and how long it runs from the start and end of its date, and Projects
	 * work out the effort per task from their rollups.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_formula_examples( array $collection_ids ): void {
		$formulas = array(
			array( 'books', 'Reading time', 'if(prop("Pages") > 350, "Long read", "Short read")' ),
			array( 'authors', 'Writes', 'prop("Genres").map(current.lower()).join(", ")' ),
			array( 'authors', 'Long reads', 'prop("Books").filter(current.prop("Pages") > 350).join(", ")' ),
			array( 'meetings', 'Length (minutes)', 'dateBetween(dateEnd(prop("Date")), dateStart(prop("Date")), "minutes")' ),
			array( 'meetings', 'Starts', 'prop("Date").dateStart().formatDate("ddd, MMM Do [at] h:mm A")' ),
			array( 'projects', 'Effort per task', 'if(prop("Task count") > 0, round(prop("Task effort") / prop("Task count"), 1), 0)' ),
		);

		foreach ( $formulas as list( $slug, $title, $expression ) ) {
			$collection_id = (int) ( $collection_ids[ $slug ] ?? 0 );
			if ( $collection_id < 1 ) {
				continue;
			}

			$field_id = $this->ensure_field_post( $collection_id, $title );
			if ( metadata_exists( 'post', $field_id, 'expression' ) ) {
				continue;
			}

			update_post_meta( $field_id, 'type', 'formula' );
			try {
				$compiled = ( new FormulaCompiler() )->compile( $expression, $collection_id, $field_id );
			} catch ( FormulaError $error ) {
				$this->warning( "Could not seed the '{$title}' formula: " . $error->getMessage() );
				continue;
			}
			FormulaCompiler::persist( $field_id, $expression, $compiled );
			FormulaMaterializer::recompute_collection( $collection_id );
			$this->log( "Seeded formula '{$title}' (ID {$field_id})." );
		}
	}

	/**
	 * Gives a couple of sample properties a default value, so new tasks start
	 * as Todo and new recommendations are dated today. A default someone
	 * changed or removed is left alone.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_field_defaults( array $collection_ids ): void {
		$defaults = array(
			'tasks'           => array(
				'Status' => array(
					'mode'  => 'value',
					'value' => 'Todo',
				),
			),
			'recommendations' => array(
				'Added on' => array( 'mode' => 'today' ),
			),
		);

		foreach ( $defaults as $slug => $by_title ) {
			$collection_id = (int) ( $collection_ids[ $slug ] ?? 0 );
			if ( $collection_id < 1 ) {
				continue;
			}
			$fields = $this->attached_fields_by_title( $collection_id );
			foreach ( $by_title as $title => $config ) {
				$field_id = (int) ( $fields[ $title ] ?? 0 );
				if ( $field_id < 1 || get_post_meta( $field_id, self::SEEDED_ONCE_META, true ) ) {
					continue;
				}
				$normalized = FieldDefaults::normalize_for_field( $field_id, $config );
				if ( null === $normalized ) {
					$this->warning( "Could not seed a default for '{$title}'." );
					continue;
				}
				update_post_meta( $field_id, FieldDefaults::META_KEY, wp_slash( FieldDefaults::encode( $normalized ) ) );
				update_post_meta( $field_id, self::SEEDED_ONCE_META, '1' );
				$this->log( "Seeded a default value for '{$title}'." );
			}
		}
	}

	/**
	 * Makes Modeling guide a Note too, so the sample workspace has a page that
	 * also shows up in a collection.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_page_traits( array $collection_ids ): void {
		$notes_id = (int) ( $collection_ids['notes'] ?? 0 );
		$page_id  = $this->find_seeded_page_id( 'Modeling guide' );
		if ( $notes_id < 1 || $page_id < 1 || get_post_meta( $page_id, self::SEEDED_ONCE_META, true ) ) {
			return;
		}

		$documents = new Documents();
		$joined    = $documents->set_memberships(
			$page_id,
			array_merge( $documents->membership_ids( $page_id ), array( $notes_id ) )
		);
		if ( is_wp_error( $joined ) ) {
			$this->warning( "Could not add 'Modeling guide' to 'notes': " . $joined->get_error_message() );
			return;
		}

		$fields = $this->attached_fields_by_title( $notes_id );
		$this->write_entry_field_values(
			$page_id,
			array(
				'Tags'    => array( 'Reference' ),
				'Pinned?' => true,
			),
			$fields,
			array_map( static fn( int $field_id ): string => (string) get_post_meta( $field_id, 'type', true ), $fields )
		);
		update_post_meta( $page_id, self::SEEDED_ONCE_META, '1' );
		$this->log( "Added 'Modeling guide' to 'notes'." );
	}

	/**
	 * Secure Custom Fields content to import from the Import screen, when
	 * SCF is active: Sample books and Sample authors post types, a Sample
	 * genres taxonomy, a field of each kind the import handles or reports,
	 * a draft, and a two-way relationship. Only from the command line: the
	 * sample content someone adds from the app stays inside Cortext, rather
	 * than adding post types to their SCF.
	 *
	 * The post types and taxonomy are saved in SCF, which registers them on
	 * later requests. Skipped when they're registered already.
	 */
	private function seed_scf_examples(): void {
		if ( $this->for_onboarding || ! function_exists( 'acf_import_field_group' ) || post_type_exists( 'sample_book' ) ) {
			return;
		}

		$post_types = array(
			'sample_book'   => array( 'Sample books', 'Sample book', array( 'title', 'editor', 'thumbnail' ) ),
			'sample_author' => array( 'Sample authors', 'Sample author', array( 'title', 'editor' ) ),
		);
		foreach ( $post_types as $name => list( $plural, $singular, $supports ) ) {
			$args = array(
				'public'       => true,
				'show_in_rest' => true,
				'supports'     => $supports,
			);
			acf_import_post_type(
				array(
					'key'       => "post_type_{$name}",
					'title'     => $plural,
					'post_type' => $name,
					'labels'    => array(
						'name'          => $plural,
						'singular_name' => $singular,
					),
					'active'    => true,
				) + $args
			);
			// SCF registers it from the next request on.
			register_post_type( $name, array( 'label' => $plural ) + $args );
		}
		$taxonomy = array(
			'public'       => true,
			'show_in_rest' => true,
		);
		acf_import_taxonomy(
			array(
				'key'         => 'taxonomy_sample_genre',
				'title'       => 'Sample genres',
				'taxonomy'    => 'sample_genre',
				'object_type' => array( 'sample_book' ),
				'labels'      => array(
					'name'          => 'Sample genres',
					'singular_name' => 'Sample genre',
				),
				'active'      => true,
			) + $taxonomy
		);
		register_taxonomy( 'sample_genre', 'sample_book', array( 'label' => 'Sample genres' ) + $taxonomy );

		$location = static fn( string $post_type ): array => array(
			array(
				array(
					'param'    => 'post_type',
					'operator' => '==',
					'value'    => $post_type,
				),
			),
		);
		$field    = static fn( string $name, string $label, string $type, array $extra = array() ): array => array(
			'key'   => "field_sample_{$name}",
			'name'  => $name,
			'label' => $label,
			'type'  => $type,
		) + $extra;

		acf_import_field_group(
			array(
				'key'      => 'group_sample_author',
				'title'    => 'Sample author details',
				'location' => $location( 'sample_author' ),
				'fields'   => array(
					$field( 'country', 'Country', 'text' ),
					$field( 'born', 'Born', 'date_picker', array( 'return_format' => 'Y-m-d' ) ),
					$field(
						'books',
						'Books',
						'relationship',
						array(
							'post_type'            => array( 'sample_book' ),
							'bidirectional'        => 1,
							'bidirectional_target' => array( 'field_sample_author' ),
						)
					),
				),
			)
		);
		acf_import_field_group(
			array(
				'key'      => 'group_sample_book',
				'title'    => 'Sample book details',
				'location' => $location( 'sample_book' ),
				'fields'   => array(
					$field( 'subtitle', 'Subtitle', 'text', array( 'instructions' => 'Shown under the title' ) ),
					$field( 'blurb', 'Blurb', 'textarea' ),
					$field( 'pages', 'Pages', 'number' ),
					$field(
						'rating',
						'Rating',
						'range',
						array(
							'min' => 0,
							'max' => 5,
						)
					),
					$field(
						'format',
						'Format',
						'select',
						array(
							'choices' => array(
								'hc' => 'Hardcover',
								'pb' => 'Paperback',
								'eb' => 'Ebook',
							),
						)
					),
					$field(
						'moods',
						'Moods',
						'checkbox',
						array(
							'choices' => array(
								'dark'  => 'Dark',
								'funny' => 'Funny',
								'cozy'  => 'Cozy',
							),
						)
					),
					$field( 'read', 'Read', 'true_false' ),
					$field( 'published', 'Published', 'date_picker' ),
					$field( 'launch', 'Launch event', 'date_time_picker' ),
					$field( 'website', 'Website', 'url' ),
					$field( 'contact', 'Contact', 'email' ),
					$field( 'cover_color', 'Cover color', 'color_picker' ),
					$field( 'setting', 'Setting', 'google_map' ),
					$field(
						'author',
						'Author',
						'post_object',
						array(
							'post_type'            => array( 'sample_author' ),
							'multiple'             => 1,
							'bidirectional'        => 1,
							'bidirectional_target' => array( 'field_sample_books' ),
						)
					),
					$field( 'owner', 'Owner', 'user' ),
					$field(
						'edition',
						'Edition',
						'group',
						array(
							'sub_fields' => array(
								$field( 'publisher', 'Publisher', 'text' ),
								$field( 'year', 'Year', 'number' ),
							),
						)
					),
					$field( 'quotes', 'Quotes', 'repeater', array( 'sub_fields' => array( $field( 'quote', 'Quote', 'text' ) ) ) ),
				),
			)
		);

		$authors = array();
		foreach ( array(
			'Ursula K. Le Guin' => array( 'USA', '19291021' ),
			'Stanisław Lem'     => array( 'Poland', '19210912' ),
		) as $name => list( $country, $born ) ) {
			$author_id = (int) wp_insert_post(
				array(
					'post_type'   => 'sample_author',
					'post_title'  => $name,
					'post_status' => 'publish',
				)
			);
			update_field( 'country', $country, $author_id );
			update_field( 'born', $born, $author_id );
			$authors[] = $author_id;
		}

		$genres = array();
		foreach ( array( 'Science fiction', 'Fantasy' ) as $genre ) {
			$term = wp_insert_term( $genre, 'sample_genre' );
			if ( is_array( $term ) ) {
				$genres[] = (int) $term['term_id'];
			}
		}

		// Title, subtitle, author, genres, blurb, pages, format, moods, read,
		// published, launch, status.
		$books = array(
			array( 'The Dispossessed', 'An ambiguous utopia', 0, array( 0 ), 'Anarres and Urras.', 387, 'pb', array( 'dark' ), true, '19740501', '2026-12-10 18:30:00', 'publish' ),
			array( 'A Wizard of Earthsea', '', 0, array( 1 ), "First line.\nSecond line.", 205, 'hc', array( 'cozy', 'dark' ), false, '19681101', '', 'publish' ),
			array( 'Solaris', 'Draft edition', 1, array( 0 ), 'The ocean thinks.', 204, 'eb', array(), true, '19610601', '', 'draft' ),
		);
		foreach ( $books as $i => $book ) {
			$book_id = (int) wp_insert_post(
				array(
					'post_type'    => 'sample_book',
					'post_title'   => $book[0],
					'post_status'  => $book[11],
					'post_content' => '<!-- wp:paragraph --><p>' . esc_html( "Notes on {$book[0]}." ) . '</p><!-- /wp:paragraph -->',
				)
			);
			wp_set_object_terms( $book_id, array_values( array_intersect_key( $genres, array_flip( $book[3] ) ) ), 'sample_genre' );
			update_field( 'subtitle', $book[1], $book_id );
			update_field( 'blurb', $book[4], $book_id );
			update_field( 'pages', $book[5], $book_id );
			update_field( 'rating', 4, $book_id );
			update_field( 'format', $book[6], $book_id );
			update_field( 'moods', $book[7], $book_id );
			update_field( 'read', $book[8], $book_id );
			update_field( 'published', $book[9], $book_id );
			if ( '' !== $book[10] ) {
				update_field( 'launch', $book[10], $book_id );
			}
			update_field( 'website', 'https://example.com/' . sanitize_title( $book[0] ), $book_id );
			update_field( 'contact', 'editor@example.com', $book_id );
			update_field( 'cover_color', '#aa3366', $book_id );
			update_field(
				'setting',
				array(
					'address' => 'Kraków, Poland',
					'lat'     => 50.06,
					'lng'     => 19.94,
				),
				$book_id
			);
			update_field( 'author', array( $authors[ $book[2] ] ), $book_id );
			update_field( 'owner', get_current_user_id(), $book_id );
			update_field(
				'edition',
				array(
					'publisher' => 'Harper',
					'year'      => 1974 + $i,
				),
				$book_id
			);
			update_field( 'quotes', array( array( 'quote' => "A line from {$book[0]}." ) ), $book_id );
		}

		$this->log( 'Added Secure Custom Fields sample books and authors to import from the Import screen.' );
	}

	/**
	 * Archives a shipped project and locks a note, once, so the sample
	 * workspace shows both states. Someone who brings them back or unlocks
	 * them keeps it that way on the next run.
	 */
	private function seed_lifecycle_examples(): void {
		$project_id = $this->entry_id_by_title( 'projects', 'Collection icon pass' );
		if ( $project_id > 0 && ! get_post_meta( $project_id, self::SEEDED_ONCE_META, true ) ) {
			$archived = ( new ArchiveCascade() )->archive( $project_id );
			if ( is_wp_error( $archived ) ) {
				$this->warning( "Could not archive 'Collection icon pass': " . $archived->get_error_message() );
			} else {
				update_post_meta( $project_id, self::SEEDED_ONCE_META, '1' );
				$this->log( "Archived 'Collection icon pass'." );
			}
		}

		$note_id = $this->entry_id_by_title( 'notes', 'How we write UI copy' );
		if ( $note_id > 0 && ! get_post_meta( $note_id, self::SEEDED_ONCE_META, true ) ) {
			DocumentFreeze::freeze( $note_id );
			update_post_meta( $note_id, self::SEEDED_ONCE_META, '1' );
			$this->log( "Locked 'How we write UI copy'." );
		}
	}

	/**
	 * Gives one task a few earlier versions, so History has something to show:
	 * its status, effort, notes and text change over the past days, and one
	 * day it was restored to its first version.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_history_examples( array $collection_ids ): void {
		$title   = 'Connect catalog records';
		$task_id = $this->entry_id_by_title( 'tasks', $title );
		if ( $task_id < 1 || get_post_meta( $task_id, self::SEEDED_HISTORY_META, true ) ) {
			return;
		}
		$fields = $this->attached_fields_by_title( (int) ( $collection_ids['tasks'] ?? 0 ) );
		if ( ! isset( $fields['Status'], $fields['Effort'], $fields['Notes'] ) ) {
			return;
		}

		// Versions keep the property values WordPress knows to save with them,
		// and fields made earlier in this run aren't registered yet.
		( new Document() )->register_field_meta();

		$keys     = array(
			'status' => 'field-' . $fields['Status'],
			'effort' => 'field-' . $fields['Effort'],
			'notes'  => 'field-' . $fields['Notes'],
		);
		$content  = (string) get_post_field( 'post_content', $task_id );
		$current  = array(
			'status'  => get_post_meta( $task_id, $keys['status'], true ),
			'effort'  => get_post_meta( $task_id, $keys['effort'], true ),
			'notes'   => (string) get_post_meta( $task_id, $keys['notes'], true ),
			'content' => $content,
			'days'    => 0,
		);
		$earlier  = static fn( string $notes, string $status, int $effort, int $days ): array => array(
			'status'  => $status,
			'effort'  => $effort,
			'notes'   => $notes,
			'content' => str_replace( $current['notes'], $notes, $content ),
			'days'    => $days,
		);
		$first    = $earlier( 'Link books and albums to their authors and artists.', 'Todo', 3, 5 );
		$versions = array(
			$first,
			$earlier( 'Link books, albums, and projects to the people behind them.', 'Doing', 5, 2 ),
			// Restored from the first version, as RestoreRevisionController
			// marks it.
			array_merge(
				$first,
				array(
					'days'     => 1,
					'restores' => 0,
				)
			),
			$current,
		);

		global $wpdb;
		$known = wp_get_post_revisions( $task_id, array( 'fields' => 'ids' ) );
		$saved = array();
		foreach ( $versions as $index => $version ) {
			foreach ( $keys as $name => $key ) {
				update_post_meta( $task_id, $key, $version[ $name ] );
			}
			RevisionThrottle::with_bypass(
				static fn() => wp_update_post(
					wp_slash(
						array(
							'ID'           => $task_id,
							'post_content' => $version['content'],
						)
					)
				)
			);
			// The version this save added, found by its ID rather than by date
			// order, which ties for versions saved in the same second.
			$ids    = wp_get_post_revisions( $task_id, array( 'fields' => 'ids' ) );
			$added  = array_diff( $ids, $known );
			$known  = $ids;
			$latest = $added ? max( $added ) : 0;

			$saved[ $index ] = $latest;
			if ( $latest && isset( $version['restores'] ) ) {
				update_metadata( 'post', $latest, RestoreRevisionController::RESTORED_FROM_META, $saved[ $version['restores'] ] );
				update_metadata( 'post', $saved[ $index - 1 ], RestoreRevisionController::BEFORE_RESTORE_META, 1 );
			}
			if ( $latest && $version['days'] > 0 ) {
				$date = gmdate( 'Y-m-d H:i:s', time() - $version['days'] * DAY_IN_SECONDS );
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Backdates a seeded revision; no API sets a revision's date.
				$wpdb->update(
					$wpdb->posts,
					array(
						'post_date'         => get_date_from_gmt( $date ),
						'post_date_gmt'     => $date,
						'post_modified'     => get_date_from_gmt( $date ),
						'post_modified_gmt' => $date,
					),
					array( 'ID' => $latest )
				);
				clean_post_cache( $latest );
			}
		}

		update_post_meta( $task_id, self::SEEDED_HISTORY_META, '1' );
		$this->log( "Gave '{$title}' a few earlier versions." );
	}

	/**
	 * Keeps a seeded document in the same lifecycle state as its container.
	 *
	 * The marker is written before the status change so restoring the container
	 * brings this document back with the rest of its cascade.
	 *
	 * @param int    $document_id Document being seeded.
	 * @param int    $container_id Parent page or collection ID.
	 * @param string $marker_key Archive marker for this relationship.
	 */
	private function archive_seeded_descendant_if_needed( int $document_id, int $container_id, string $marker_key ): void {
		if (
			$document_id < 1
			|| $container_id < 1
			|| Documents::STATUS_ARCHIVED !== get_post_status( $container_id )
			|| Documents::STATUS_ARCHIVED === get_post_status( $document_id )
		) {
			return;
		}

		update_post_meta( $document_id, $marker_key, $container_id );
		$result = wp_update_post(
			array(
				'ID'          => $document_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			),
			true
		);
		if ( $result instanceof \WP_Error || 0 === $result ) {
			delete_post_meta( $document_id, $marker_key );
			$this->error( "Could not archive seeded document {$document_id} with its container." );
		}
	}

	/**
	 * Rewrites a seeded row's content when its sample content version is
	 * stale. Rows already on the current version keep their content and only
	 * gain the icon or cover blocks they are missing.
	 *
	 * @param int    $entry_id  Row post ID.
	 * @param string $content   Current sample content, without header blocks.
	 * @param bool   $has_icon  Whether the row has an icon.
	 * @param bool   $has_cover Whether the row has a cover.
	 */
	private function update_entry_content( int $entry_id, string $content, bool $has_icon, bool $has_cover ): void {
		$content_version = (string) get_post_meta( $entry_id, '_cortext_seed_entry_content_version', true );
		if ( self::ENTRY_CONTENT_VERSION === $content_version ) {
			$this->add_missing_identity_blocks( $entry_id, $has_icon, $has_cover );
			return;
		}

		wp_update_post(
			array(
				'ID'           => $entry_id,
				'post_content' => DocumentIdentity::with_identity_blocks( $content, $has_icon, $has_cover ),
			)
		);
		update_post_meta( $entry_id, '_cortext_seed_entry_content_version', self::ENTRY_CONTENT_VERSION );
	}

	/**
	 * Seeds relation and rollup examples after all base collections exist.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_relationship_examples( array $collection_ids ): void {
		$this->seed_literature_relationships( $collection_ids );
		$this->seed_music_relationships( $collection_ids );
		$this->seed_work_relationships( $collection_ids );
		$this->seed_recommendation_relationships( $collection_ids );
		$this->seed_meeting_relationships( $collection_ids );
	}

	/**
	 * Seeds the literature relation graph and rollups.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_literature_relationships( array $collection_ids ): void {
		$books_id      = $collection_ids['books'] ?? 0;
		$authors_id    = $collection_ids['authors'] ?? 0;
		$publishers_id = $collection_ids['publishers'] ?? 0;

		if ( $books_id < 1 || $authors_id < 1 || $publishers_id < 1 ) {
			return;
		}

		$author_relation    = $this->ensure_relation_pair(
			$books_id,
			'Author',
			$authors_id,
			'Books',
			false,
			true
		);
		$publisher_relation = $this->ensure_relation_pair(
			$books_id,
			'Publisher',
			$publishers_id,
			'Books',
			false,
			true
		);

		$book_fields = $this->attached_fields_by_title( $books_id );
		$this->ensure_rollup_field( $authors_id, 'Book count', $author_relation['reverse_id'], 0, 'count' );
		$this->ensure_rollup_field( $authors_id, 'Book genres', $author_relation['reverse_id'], $book_fields['Genre'] ?? 0, 'show_unique' );
		$this->ensure_rollup_field( $authors_id, 'Latest book', $author_relation['reverse_id'], $book_fields['Year'] ?? 0, 'max' );
		$this->ensure_rollup_field( $authors_id, 'Average rating', $author_relation['reverse_id'], $book_fields['Rating'] ?? 0, 'avg' );
		$this->ensure_rollup_field( $publishers_id, 'Catalog count', $publisher_relation['reverse_id'], 0, 'count' );
		$this->ensure_rollup_field( $publishers_id, 'Catalog genres', $publisher_relation['reverse_id'], $book_fields['Genre'] ?? 0, 'show_unique' );
		$this->ensure_rollup_field( $publishers_id, 'Latest publication', $publisher_relation['reverse_id'], $book_fields['Year'] ?? 0, 'max' );

		$this->set_relations_from_title_map( 'books', $author_relation['source_id'], $this->book_author_relations() );
		$this->set_relations_from_title_map( 'books', $publisher_relation['source_id'], $this->book_publisher_relations() );
	}

	/**
	 * Seeds the music relation graph and rollups.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_music_relationships( array $collection_ids ): void {
		$musicians_id = $collection_ids['musicians'] ?? 0;
		$albums_id    = $collection_ids['albums'] ?? 0;
		$labels_id    = $collection_ids['labels'] ?? 0;
		$tracks_id    = $collection_ids['tracks'] ?? 0;

		if ( $musicians_id < 1 || $albums_id < 1 || $labels_id < 1 || $tracks_id < 1 ) {
			return;
		}

		$artist_relation = $this->ensure_relation_pair(
			$albums_id,
			'Artist',
			$musicians_id,
			'Albums',
			false,
			true
		);
		$label_relation  = $this->ensure_relation_pair(
			$albums_id,
			'Label',
			$labels_id,
			'Albums',
			false,
			true
		);
		$track_relation  = $this->ensure_relation_pair(
			$tracks_id,
			'Album',
			$albums_id,
			'Tracks',
			false,
			true
		);

		$album_fields = $this->attached_fields_by_title( $albums_id );
		$track_fields = $this->attached_fields_by_title( $tracks_id );
		$this->ensure_rollup_field( $musicians_id, 'Album count', $artist_relation['reverse_id'], 0, 'count' );
		$this->ensure_rollup_field( $musicians_id, 'Album genres', $artist_relation['reverse_id'], $album_fields['Genre'] ?? 0, 'show_unique' );
		$this->ensure_rollup_field( $musicians_id, 'Latest release', $artist_relation['reverse_id'], $album_fields['Year'] ?? 0, 'max' );
		$this->ensure_rollup_field( $labels_id, 'Release count', $label_relation['reverse_id'], 0, 'count' );
		$this->ensure_rollup_field( $labels_id, 'Release genres', $label_relation['reverse_id'], $album_fields['Genre'] ?? 0, 'show_unique' );
		$this->ensure_rollup_field( $labels_id, 'Latest release', $label_relation['reverse_id'], $album_fields['Year'] ?? 0, 'max' );
		$this->ensure_rollup_field( $albums_id, 'Track count', $track_relation['reverse_id'], 0, 'count' );
		$this->ensure_rollup_field( $albums_id, 'Runtime', $track_relation['reverse_id'], $track_fields['Duration'] ?? 0, 'sum' );
		$this->ensure_rollup_field( $albums_id, 'Track moods', $track_relation['reverse_id'], $track_fields['Mood'] ?? 0, 'show_unique' );

		$this->set_relations_from_title_map( 'albums', $artist_relation['source_id'], $this->album_artist_relations() );
		$this->seed_musician_photos( $musicians_id );
		$this->set_relations_from_title_map( 'albums', $label_relation['source_id'], $this->album_label_relations() );
		$this->set_relations_from_title_map( 'tracks', $track_relation['source_id'], $this->track_album_relations() );
	}

	/**
	 * Seeds the work relation graph and rollups.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_work_relationships( array $collection_ids ): void {
		$projects_id = $collection_ids['projects'] ?? 0;
		$tasks_id    = $collection_ids['tasks'] ?? 0;
		$people_id   = $collection_ids['people'] ?? 0;

		if ( $projects_id < 1 || $tasks_id < 1 || $people_id < 1 ) {
			return;
		}

		$task_project_relation  = $this->ensure_relation_pair(
			$tasks_id,
			'Project',
			$projects_id,
			'Tasks',
			false,
			true
		);
		$task_assignee_relation = $this->ensure_relation_pair(
			$tasks_id,
			'Assignee',
			$people_id,
			'Assigned tasks',
			false,
			true
		);
		$project_owner_relation = $this->ensure_relation_pair(
			$projects_id,
			'Owner',
			$people_id,
			'Owned projects',
			false,
			true
		);

		$task_fields = $this->attached_fields_by_title( $tasks_id );
		$this->ensure_rollup_field( $projects_id, 'Task count', $task_project_relation['reverse_id'], 0, 'count' );
		$this->ensure_rollup_field( $projects_id, 'Task effort', $task_project_relation['reverse_id'], $task_fields['Effort'] ?? 0, 'sum' );
		$this->ensure_rollup_field( $projects_id, 'Tasks done', $task_project_relation['reverse_id'], $task_fields['Done?'] ?? 0, 'percent_checked' );
		$this->ensure_rollup_field( $projects_id, 'Task statuses', $task_project_relation['reverse_id'], $task_fields['Status'] ?? 0, 'show_unique' );
		$task_names = $this->ensure_rollup_field( $projects_id, 'Task names', $task_project_relation['reverse_id'], 0, 'show_original' );
		update_post_meta( $task_names, 'rollup_target_type', Field::ROLLUP_TITLE_TARGET );
		$this->ensure_rollup_field( $projects_id, 'Latest task due', $task_project_relation['reverse_id'], $task_fields['Due'] ?? 0, 'latest' );
		$this->ensure_rollup_field( $projects_id, 'Task due range', $task_project_relation['reverse_id'], $task_fields['Due'] ?? 0, 'date_range' );
		$this->ensure_rollup_field( $people_id, 'Assigned task count', $task_assignee_relation['reverse_id'], 0, 'count' );
		$this->ensure_rollup_field( $people_id, 'Owned project count', $project_owner_relation['reverse_id'], 0, 'count' );

		$this->set_relations_from_title_map( 'tasks', $task_project_relation['source_id'], $this->task_project_relations() );
		$this->set_relations_from_title_map( 'tasks', $task_assignee_relation['source_id'], $this->task_assignee_relations() );
		$this->set_relations_from_title_map( 'projects', $project_owner_relation['source_id'], $this->project_owner_relations() );
	}

	/**
	 * Seeds who recommended each book and album in Recommendations.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_recommendation_relationships( array $collection_ids ): void {
		$recommendations_id = $collection_ids['recommendations'] ?? 0;
		$people_id          = $collection_ids['people'] ?? 0;

		if ( $recommendations_id < 1 || $people_id < 1 ) {
			return;
		}

		$recommender_relation = $this->ensure_relation_pair(
			$recommendations_id,
			'Recommended by',
			$people_id,
			'Recommendations',
			false,
			true
		);

		$this->set_relations_from_title_map( 'recommendations', $recommender_relation['source_id'], $this->recommendation_recommender_relations() );
	}

	/**
	 * Seeds who attended each meeting.
	 *
	 * @param array<string,int> $collection_ids Collection IDs keyed by slug.
	 */
	private function seed_meeting_relationships( array $collection_ids ): void {
		$meetings_id = $collection_ids['meetings'] ?? 0;
		$people_id   = $collection_ids['people'] ?? 0;

		if ( $meetings_id < 1 || $people_id < 1 ) {
			return;
		}

		$attendee_relation = $this->ensure_relation_pair(
			$meetings_id,
			'Attendees',
			$people_id,
			'Meetings',
			true,
			true
		);

		$this->set_relations_from_title_map( 'meetings', $attendee_relation['source_id'], $this->meeting_attendee_relations() );
	}

	/**
	 * Seeds relation values from source-title to target-title maps.
	 *
	 * @param string                        $source_slug Source collection slug.
	 * @param int                           $field_id Relation field ID.
	 * @param array<string,string|string[]> $relations Source title => target title(s).
	 */
	private function set_relations_from_title_map( string $source_slug, int $field_id, array $relations ): void {
		if ( ! $this->seed_full_dataset ) {
			$relations = $this->compact_relation_map( $source_slug, $field_id, $relations );
		}

		foreach ( $relations as $source_title => $target_titles ) {
			$this->set_relation_by_titles(
				$source_slug,
				(string) $source_title,
				$field_id,
				is_array( $target_titles ) ? $target_titles : array( $target_titles )
			);
		}
	}

	/**
	 * Filters full relation maps down to rows present in compact seed mode.
	 *
	 * @param string                        $source_slug Source collection slug.
	 * @param int                           $field_id Relation field ID.
	 * @param array<string,string|string[]> $relations Source title => target title(s).
	 * @return array<string,string|string[]>
	 */
	private function compact_relation_map( string $source_slug, int $field_id, array $relations ): array {
		$titles_by_slug = $this->compact_seed_entry_titles();
		$source_titles  = array_fill_keys( $titles_by_slug[ $source_slug ] ?? array(), true );

		$target_collection_id = (int) get_post_meta( $field_id, 'related_collection_id', true );
		$target_slug          = $target_collection_id > 0 ? (string) get_post_meta( $target_collection_id, 'cortext_seed_slug', true ) : '';
		$target_titles        = array_fill_keys( $titles_by_slug[ $target_slug ] ?? array(), true );

		if ( ! $source_titles || ! $target_titles ) {
			return array();
		}

		$filtered = array();
		foreach ( $relations as $source_title => $raw_target_titles ) {
			$source_title = (string) $source_title;
			if ( ! isset( $source_titles[ $source_title ] ) ) {
				continue;
			}

			$raw_target_titles = is_array( $raw_target_titles ) ? $raw_target_titles : array( $raw_target_titles );
			$kept_targets      = array_values(
				array_filter(
					$raw_target_titles,
					static fn( $target_title ): bool => isset( $target_titles[ (string) $target_title ] )
				)
			);
			if ( ! $kept_targets ) {
				continue;
			}

			$filtered[ $source_title ] = 1 === count( $kept_targets )
				? (string) $kept_targets[0]
				: array_map( 'strval', $kept_targets );
		}

		return $filtered;
	}

	/**
	 * Returns seeded Book -> Author relations.
	 *
	 * @return array<string,string>
	 */
	private function book_author_relations(): array {
		return array(
			'The Left Hand of Darkness'       => 'Ursula K. Le Guin',
			'The Dispossessed'                => 'Ursula K. Le Guin',
			'A Wizard of Earthsea'            => 'Ursula K. Le Guin',
			'Kindred'                         => 'Octavia E. Butler',
			'Parable of the Sower'            => 'Octavia E. Butler',
			'Dawn'                            => 'Octavia E. Butler',
			'One Hundred Years of Solitude'   => 'Gabriel Garcia Marquez',
			'Love in the Time of Cholera'     => 'Gabriel Garcia Marquez',
			'Beloved'                         => 'Toni Morrison',
			'Song of Solomon'                 => 'Toni Morrison',
			'Mrs Dalloway'                    => 'Virginia Woolf',
			'To the Lighthouse'               => 'Virginia Woolf',
			'Sense and Sensibility'           => 'Jane Austen',
			'Pride and Prejudice'             => 'Jane Austen',
			'Mansfield Park'                  => 'Jane Austen',
			'Emma'                            => 'Jane Austen',
			'Northanger Abbey'                => 'Jane Austen',
			'Persuasion'                      => 'Jane Austen',
			'The Trial'                       => 'Franz Kafka',
			'The Castle'                      => 'Franz Kafka',
			'Invisible Cities'                => 'Italo Calvino',
			'If on a winter night a traveler' => 'Italo Calvino',
			'Ficciones'                       => 'Jorge Luis Borges',
			'Labyrinths'                      => 'Jorge Luis Borges',
			'Things Fall Apart'               => 'Chinua Achebe',
			'No Longer at Ease'               => 'Chinua Achebe',
			'The Passion According to G.H.'   => 'Clarice Lispector',
			'The Hour of the Star'            => 'Clarice Lispector',
			'The Tale of Genji'               => 'Murasaki Shikibu',
			'Childhoods End'                  => 'Arthur C. Clarke',
			'Rendezvous with Rama'            => 'Arthur C. Clarke',
			'Frankenstein'                    => 'Mary Shelley',
			'The Last Man'                    => 'Mary Shelley',
			'The Fifth Season'                => 'N. K. Jemisin',
			'The Obelisk Gate'                => 'N. K. Jemisin',
			'Never Let Me Go'                 => 'Kazuo Ishiguro',
			'Klara and the Sun'               => 'Kazuo Ishiguro',
			'The Name of the Rose'            => 'Umberto Eco',
			'Foucaults Pendulum'              => 'Umberto Eco',
			'The Savage Detectives'           => 'Roberto Bolano',
			'2666'                            => 'Roberto Bolano',
			'The Vegetarian'                  => 'Han Kang',
			'Human Acts'                      => 'Han Kang',
			'The Master and Margarita'        => 'Mikhail Bulgakov',
			'Heart of a Dog'                  => 'Mikhail Bulgakov',
			'Midnights Children'              => 'Salman Rushdie',
			'The Satanic Verses'              => 'Salman Rushdie',
			'The Colour of Magic'             => 'Terry Pratchett',
			'Mort'                            => 'Terry Pratchett',
			'Guards! Guards!'                 => 'Terry Pratchett',
			'Small Gods'                      => 'Terry Pratchett',
			'Hogfather'                       => 'Terry Pratchett',
			'Going Postal'                    => 'Terry Pratchett',
			'The Beautiful Ones'              => 'Prince',
			'Miles: The Autobiography'        => 'Miles Davis',
		);
	}

	/**
	 * Returns seeded Book -> Publisher relations.
	 *
	 * @return array<string,string>
	 */
	private function book_publisher_relations(): array {
		return array(
			'The Left Hand of Darkness'       => 'Gollancz',
			'The Dispossessed'                => 'Gollancz',
			'A Wizard of Earthsea'            => 'Penguin Classics',
			'Kindred'                         => 'Vintage',
			'Parable of the Sower'            => 'Orbit',
			'Dawn'                            => 'Orbit',
			'One Hundred Years of Solitude'   => 'Penguin Classics',
			'Love in the Time of Cholera'     => 'Vintage',
			'Beloved'                         => 'Vintage',
			'Song of Solomon'                 => 'Vintage',
			'Mrs Dalloway'                    => 'Penguin Classics',
			'To the Lighthouse'               => 'Penguin Classics',
			'Sense and Sensibility'           => 'Penguin Classics',
			'Pride and Prejudice'             => 'Penguin Classics',
			'Mansfield Park'                  => 'Penguin Classics',
			'Emma'                            => 'Penguin Classics',
			'Northanger Abbey'                => 'Penguin Classics',
			'Persuasion'                      => 'Penguin Classics',
			'The Trial'                       => 'Everyman Library',
			'The Castle'                      => 'Everyman Library',
			'Invisible Cities'                => 'Vintage',
			'If on a winter night a traveler' => 'Vintage',
			'Ficciones'                       => 'New Directions',
			'Labyrinths'                      => 'New Directions',
			'Things Fall Apart'               => 'Penguin Classics',
			'No Longer at Ease'               => 'Penguin Classics',
			'The Passion According to G.H.'   => 'New Directions',
			'The Hour of the Star'            => 'New Directions',
			'The Tale of Genji'               => 'Penguin Classics',
			'Childhoods End'                  => 'Gollancz',
			'Rendezvous with Rama'            => 'Gollancz',
			'Frankenstein'                    => 'Penguin Classics',
			'The Last Man'                    => 'Penguin Classics',
			'The Fifth Season'                => 'Orbit',
			'The Obelisk Gate'                => 'Orbit',
			'Never Let Me Go'                 => 'Faber and Faber',
			'Klara and the Sun'               => 'Faber and Faber',
			'The Name of the Rose'            => 'Farrar Straus and Giroux',
			'Foucaults Pendulum'              => 'Farrar Straus and Giroux',
			'The Savage Detectives'           => 'Farrar Straus and Giroux',
			'2666'                            => 'Farrar Straus and Giroux',
			'The Vegetarian'                  => 'Seagull Books',
			'Human Acts'                      => 'Seagull Books',
			'The Master and Margarita'        => 'Penguin Classics',
			'Heart of a Dog'                  => 'Penguin Classics',
			'Midnights Children'              => 'Vintage',
			'The Satanic Verses'              => 'Vintage',
			'The Colour of Magic'             => 'Gollancz',
			'Mort'                            => 'Gollancz',
			'Guards! Guards!'                 => 'Gollancz',
			'Small Gods'                      => 'Gollancz',
			'Hogfather'                       => 'Gollancz',
			'Going Postal'                    => 'Gollancz',
			'The Beautiful Ones'              => 'Spiegel and Grau',
			'Miles: The Autobiography'        => 'Simon and Schuster',
		);
	}

	/**
	 * Fills each artist's Photos with their portrait and their albums' art,
	 * so the files property has rows with several images. Rows that already
	 * hold files keep them.
	 *
	 * @param int $musicians_id Musicians collection ID.
	 */
	private function seed_musician_photos( int $musicians_id ): void {
		$field_id = (int) ( $this->attached_fields_by_title( $musicians_id )['Photos'] ?? 0 );
		if ( $field_id < 1 ) {
			return;
		}

		$albums_by_artist = array();
		foreach ( $this->album_artist_relations() as $album => $artist ) {
			$albums_by_artist[ $artist ][] = $album;
		}

		$store = new FieldValueStore();
		foreach ( $albums_by_artist as $artist => $albums ) {
			$row_id = $this->entry_id_by_title( 'musicians', $artist );
			if ( $row_id < 1 || count( get_post_meta( $row_id, "field-{$field_id}", false ) ) > 0 ) {
				continue;
			}

			$paths = array( $this->bundled_icon_path( 'musicians', $artist ) );
			foreach ( $albums as $album ) {
				$paths[] = $this->bundled_icon_path( 'albums', $album );
			}
			$attachment_ids = array();
			foreach ( array_filter( $paths ) as $path ) {
				$attachment_id = $this->ensure_attachment_from_path( $path );
				if ( $attachment_id > 0 ) {
					$attachment_ids[] = $attachment_id;
				}
			}
			if ( count( $attachment_ids ) > 0 ) {
				$store->write_value( $row_id, $field_id, 'files', $attachment_ids, $musicians_id );
			}
		}
	}

	/**
	 * Returns seeded Album -> Artist relations.
	 *
	 * @return array<string,string>
	 */
	private function album_artist_relations(): array {
		return array(
			'Homogenic'                            => 'Björk',
			'Vespertine'                           => 'Björk',
			'Blackstar'                            => 'David Bowie',
			'Low'                                  => 'David Bowie',
			'Blue'                                 => 'Joni Mitchell',
			'Hejira'                               => 'Joni Mitchell',
			'Kind of Blue'                         => 'Miles Davis',
			'Bitches Brew'                         => 'Miles Davis',
			'Pastel Blues'                         => 'Nina Simone',
			'Wild Is the Wind'                     => 'Nina Simone',
			'Kid A'                                => 'Radiohead',
			'In Rainbows'                          => 'Radiohead',
			'To Pimp a Butterfly'                  => 'Kendrick Lamar',
			'DAMN.'                                => 'Kendrick Lamar',
			'Hounds of Love'                       => 'Kate Bush',
			'The Dreaming'                         => 'Kate Bush',
			'Ambient 1: Music for Airports'        => 'Brian Eno',
			'Another Green World'                  => 'Brian Eno',
			'Zombie'                               => 'Fela Kuti',
			'Expensive Shit'                       => 'Fela Kuti',
			'Diamond Life'                         => 'Sade',
			'Love Deluxe'                          => 'Sade',
			'Selected Ambient Works 85-92'         => 'Aphex Twin',
			'Richard D. James Album'               => 'Aphex Twin',
			'The Miseducation of Lauryn Hill'      => 'Lauryn Hill',
			'Remain in Light'                      => 'Talking Heads',
			'Speaking in Tongues'                  => 'Talking Heads',
			'The Low End Theory'                   => 'A Tribe Called Quest',
			'Midnight Marauders'                   => 'A Tribe Called Quest',
			'Dummy'                                => 'Portishead',
			'Third'                                => 'Portishead',
			'Async'                                => 'Ryuichi Sakamoto',
			'Thousand Knives'                      => 'Ryuichi Sakamoto',
			'A Seat at the Table'                  => 'Solange',
			'When I Get Home'                      => 'Solange',
			'Abbey Road'                           => 'The Beatles',
			'Sgt. Peppers Lonely Hearts Club Band' => 'The Beatles',
			'The Dark Side of the Moon'            => 'Pink Floyd',
			'The Wall'                             => 'Pink Floyd',
			'Purple Rain'                          => 'Prince',
			'Take This to Your Grave'              => 'Fall Out Boy',
			'From Under the Cork Tree'             => 'Fall Out Boy',
			'Infinity on High'                     => 'Fall Out Boy',
			'Save Rock and Roll'                   => 'Fall Out Boy',
			'El Listón de tu Pelo'                 => 'Los Ángeles Azules',
			'Cómo te voy a olvidar'                => 'Los Ángeles Azules',
			'De Buenas Raíces'                     => 'Los Ángeles Azules',
		);
	}

	/**
	 * Returns seeded Album -> Label relations.
	 *
	 * @return array<string,string>
	 */
	private function album_label_relations(): array {
		return array(
			'Homogenic'                            => 'One Little Independent',
			'Vespertine'                           => 'One Little Independent',
			'Blackstar'                            => 'RCA',
			'Low'                                  => 'RCA',
			'Blue'                                 => 'Asylum',
			'Hejira'                               => 'Asylum',
			'Kind of Blue'                         => 'Columbia',
			'Bitches Brew'                         => 'Columbia',
			'Pastel Blues'                         => 'Columbia',
			'Wild Is the Wind'                     => 'Columbia',
			'Kid A'                                => 'XL Recordings',
			'In Rainbows'                          => 'XL Recordings',
			'To Pimp a Butterfly'                  => 'Top Dawg Entertainment',
			'DAMN.'                                => 'Top Dawg Entertainment',
			'Hounds of Love'                       => 'EMI',
			'The Dreaming'                         => 'EMI',
			'Ambient 1: Music for Airports'        => 'Island',
			'Another Green World'                  => 'Island',
			'Zombie'                               => 'Island',
			'Expensive Shit'                       => 'Island',
			'Diamond Life'                         => 'Epic',
			'Love Deluxe'                          => 'Epic',
			'Selected Ambient Works 85-92'         => 'Warp',
			'Richard D. James Album'               => 'Warp',
			'The Miseducation of Lauryn Hill'      => 'Columbia',
			'Remain in Light'                      => 'Sire',
			'Speaking in Tongues'                  => 'Sire',
			'The Low End Theory'                   => 'Jive',
			'Midnight Marauders'                   => 'Jive',
			'Dummy'                                => 'Island',
			'Third'                                => 'Island',
			'Async'                                => 'Milan',
			'Thousand Knives'                      => 'Columbia',
			'A Seat at the Table'                  => 'Columbia',
			'When I Get Home'                      => 'Columbia',
			'Abbey Road'                           => 'Apple Records',
			'Sgt. Peppers Lonely Hearts Club Band' => 'Apple Records',
			'The Dark Side of the Moon'            => 'Harvest',
			'The Wall'                             => 'Harvest',
			'Purple Rain'                          => 'Warner Bros. Records',
			'Take This to Your Grave'              => 'Fueled by Ramen',
			'From Under the Cork Tree'             => 'Fueled by Ramen',
			'Infinity on High'                     => 'Island',
			'Save Rock and Roll'                   => 'Island',
			'El Listón de tu Pelo'                 => 'Disa',
			'Cómo te voy a olvidar'                => 'Disa',
			'De Buenas Raíces'                     => 'Disa',
		);
	}

	/**
	 * Returns seeded Track -> Album relations.
	 *
	 * @return array<string,string>
	 */
	private function track_album_relations(): array {
		return array(
			'Jóga'                                    => 'Homogenic',
			'Bachelorette'                            => 'Homogenic',
			'Hidden Place'                            => 'Vespertine',
			'Pagan Poetry'                            => 'Vespertine',
			'Blackstar'                               => 'Blackstar',
			'Lazarus'                                 => 'Blackstar',
			'Speed of Life'                           => 'Low',
			'Warszawa'                                => 'Low',
			'Carey'                                   => 'Blue',
			'A Case of You'                           => 'Blue',
			'Coyote'                                  => 'Hejira',
			'Amelia'                                  => 'Hejira',
			'So What'                                 => 'Kind of Blue',
			'Blue in Green'                           => 'Kind of Blue',
			'Come Together'                           => 'Abbey Road',
			'Here Comes the Sun'                      => 'Abbey Road',
			'Lucy in the Sky with Diamonds'           => 'Sgt. Peppers Lonely Hearts Club Band',
			'A Day in the Life'                       => 'Sgt. Peppers Lonely Hearts Club Band',
			'Time'                                    => 'The Dark Side of the Moon',
			'Money'                                   => 'The Dark Side of the Moon',
			'Another Brick in the Wall, Part 2'       => 'The Wall',
			'Comfortably Numb'                        => 'The Wall',
			'Let\'s Go Crazy'                         => 'Purple Rain',
			'When Doves Cry'                          => 'Purple Rain',
			'Dead on Arrival'                         => 'Take This to Your Grave',
			'Grand Theft Autumn/Where Is Your Boy'    => 'Take This to Your Grave',
			'Dance, Dance'                            => 'From Under the Cork Tree',
			'Sugar, We\'re Goin Down'                 => 'From Under the Cork Tree',
			'The Take Over, the Breaks Over'          => 'Infinity on High',
			'This Ain\'t a Scene, It\'s an Arms Race' => 'Infinity on High',
			'The Phoenix'                             => 'Save Rock and Roll',
			'My Songs Know What You Did in the Dark (Light Em Up)' => 'Save Rock and Roll',
			'Pharaohs Dance'                          => 'Bitches Brew',
			'Spanish Key'                             => 'Bitches Brew',
			'Sinnerman'                               => 'Pastel Blues',
			'Strange Fruit'                           => 'Pastel Blues',
			'Everything in Its Right Place'           => 'Kid A',
			'Idioteque'                               => 'Kid A',
			'15 Step'                                 => 'In Rainbows',
			'Reckoner'                                => 'In Rainbows',
			'Wesleys Theory'                          => 'To Pimp a Butterfly',
			'Alright'                                 => 'To Pimp a Butterfly',
			'DNA.'                                    => 'DAMN.',
			'DUCKWORTH.'                              => 'DAMN.',
			'Running Up That Hill'                    => 'Hounds of Love',
			'Cloudbusting'                            => 'Hounds of Love',
			'Suspended in Gaffa'                      => 'The Dreaming',
			'Sat in Your Lap'                         => 'The Dreaming',
			'1/1'                                     => 'Ambient 1: Music for Airports',
			'2/1'                                     => 'Ambient 1: Music for Airports',
			'St. Elmos Fire'                          => 'Another Green World',
			'The Big Ship'                            => 'Another Green World',
			'Zombie'                                  => 'Zombie',
			'Mister Follow Follow'                    => 'Zombie',
			'Smooth Operator'                         => 'Diamond Life',
			'Your Love Is King'                       => 'Diamond Life',
			'No Ordinary Love'                        => 'Love Deluxe',
			'Cherish the Day'                         => 'Love Deluxe',
			'Xtal'                                    => 'Selected Ambient Works 85-92',
			'Ageispolis'                              => 'Selected Ambient Works 85-92',
			'4'                                       => 'Richard D. James Album',
			'Girl/Boy Song'                           => 'Richard D. James Album',
			'Doo Wop'                                 => 'The Miseducation of Lauryn Hill',
			'Ex-Factor'                               => 'The Miseducation of Lauryn Hill',
			'Born Under Punches'                      => 'Remain in Light',
			'Once in a Lifetime'                      => 'Remain in Light',
			'Burning Down the House'                  => 'Speaking in Tongues',
			'This Must Be the Place'                  => 'Speaking in Tongues',
			'Buggin Out'                              => 'The Low End Theory',
			'Scenario'                                => 'The Low End Theory',
			'Electric Relaxation'                     => 'Midnight Marauders',
			'Award Tour'                              => 'Midnight Marauders',
			'Mysterons'                               => 'Dummy',
			'Glory Box'                               => 'Dummy',
			'The Rip'                                 => 'Third',
			'Machine Gun'                             => 'Third',
			'andata'                                  => 'Async',
			'fullmoon'                                => 'Async',
			'Cranes in the Sky'                       => 'A Seat at the Table',
			'Dont Touch My Hair'                      => 'A Seat at the Table',
			'Things I Imagined'                       => 'When I Get Home',
			'Binz'                                    => 'When I Get Home',
		);
	}

	/**
	 * Returns seeded Project -> Owner relations.
	 *
	 * @return array<string,string>
	 */
	private function project_owner_relations(): array {
		return array(
			'Prepare public beta workspace' => 'Miguel Fonseca',
			'Relation field polish'         => 'Hector Prieto',
			'Row detail editing'            => 'Hector Prieto',
			'Collection icon pass'          => 'Ava Chen',
			'Import modeling guide'         => 'Sam Rivera',
			'DataViews saved views'         => 'Priya Shah',
			'Public collection templates'   => 'Mina Park',
			'Performance baseline'          => 'Rae Kim',
		);
	}

	/**
	 * Returns seeded Task -> Project relations.
	 *
	 * @return array<string,string>
	 */
	private function task_project_relations(): array {
		return array(
			'Connect catalog records'                     => 'Prepare public beta workspace',
			'Check collection icons in the sidebar'       => 'Collection icon pass',
			'Review author rollups'                       => 'Prepare public beta workspace',
			'Review album rollups'                        => 'Prepare public beta workspace',
			'Refresh welcome page copy'                   => 'Prepare public beta workspace',
			'Add guide pages to the tour'                 => 'Prepare public beta workspace',
			'Check relation picker with dozens of rows'   => 'Relation field polish',
			'Review option colors'                        => 'Prepare public beta workspace',
			'Review ownership relations'                  => 'Relation field polish',
			'Review task relation examples'               => 'Prepare public beta workspace',
			'Refresh guide pages after edits'             => 'Prepare public beta workspace',
			'Explain fresh workspace setup'               => 'Import modeling guide',
			'Check relation fields in row detail'         => 'Row detail editing',
			'Review sidebar icon spacing'                 => 'Collection icon pass',
			'Review publisher catalog examples'           => 'Prepare public beta workspace',
			'Review label catalog examples'               => 'Prepare public beta workspace',
			'Check table horizontal scroll'               => 'Performance baseline',
			'Review task footer calculations'             => 'DataViews saved views',
			'Review collection creation defaults'         => 'Import modeling guide',
			'Design row page opening states'              => 'Row detail editing',
			'Draft import notes'                          => 'Import modeling guide',
			'Profile rollup formatting'                   => 'Performance baseline',
			'Review empty date displays'                  => 'Row detail editing',
			'Write quick tour checklist'                  => 'Import modeling guide',
			'Check collection home preference with icons' => 'Collection icon pass',
			'Retire outdated content references'          => 'Prepare public beta workspace',
			'Plan saved view examples'                    => 'DataViews saved views',
			'Review mobile table density'                 => 'Performance baseline',
			'Review cover image fallbacks'                => 'Collection icon pass',
			'Draft relation-chip tour'                    => 'Import modeling guide',
		);
	}

	/**
	 * Returns seeded Task -> Assignee relations.
	 *
	 * @return array<string,string>
	 */
	private function task_assignee_relations(): array {
		return array(
			'Connect catalog records'                     => 'Hector Prieto',
			'Check collection icons in the sidebar'       => 'Ava Chen',
			'Review author rollups'                       => 'Hector Prieto',
			'Review album rollups'                        => 'Hector Prieto',
			'Refresh welcome page copy'                   => 'Nora Singh',
			'Add guide pages to the tour'                 => 'Nora Singh',
			'Check relation picker with dozens of rows'   => 'Sam Rivera',
			'Review option colors'                        => 'Rae Kim',
			'Review ownership relations'                  => 'Hector Prieto',
			'Review task relation examples'               => 'Owen Brooks',
			'Refresh guide pages after edits'             => 'Priya Shah',
			'Explain fresh workspace setup'               => 'Eli Novak',
			'Check relation fields in row detail'         => 'Hector Prieto',
			'Review sidebar icon spacing'                 => 'Mina Park',
			'Review publisher catalog examples'           => 'Owen Brooks',
			'Review label catalog examples'               => 'Owen Brooks',
			'Check table horizontal scroll'               => 'Rae Kim',
			'Review task footer calculations'             => 'Leo Martin',
			'Review collection creation defaults'         => 'Sam Rivera',
			'Design row page opening states'              => 'Mina Park',
			'Draft import notes'                          => 'Eli Novak',
			'Profile rollup formatting'                   => 'Rae Kim',
			'Review empty date displays'                  => 'Leo Martin',
			'Write quick tour checklist'                  => 'Nora Singh',
			'Check collection home preference with icons' => 'Priya Shah',
			'Retire outdated content references'          => 'Hector Prieto',
			'Plan saved view examples'                    => 'Priya Shah',
			'Review mobile table density'                 => 'Mina Park',
			'Review cover image fallbacks'                => 'Leo Martin',
			'Draft relation-chip tour'                    => 'Nora Singh',
		);
	}

	/**
	 * Returns seeded Recommendation -> Team member relations.
	 *
	 * @return array<string,string>
	 */
	private function recommendation_recommender_relations(): array {
		return array(
			'Mrs Dalloway'              => 'Nora Singh',
			'Frankenstein'              => 'Miguel Fonseca',
			'Small Gods'                => 'Hector Prieto',
			'Abbey Road'                => 'Miguel Fonseca',
			'The Dark Side of the Moon' => 'Nora Singh',
			'Purple Rain'               => 'Hector Prieto',
		);
	}

	/**
	 * Returns seeded Meeting -> People relations.
	 *
	 * @return array<string,string[]>
	 */
	private function meeting_attendee_relations(): array {
		return array(
			'Public beta kickoff'   => array( 'Miguel Fonseca', 'Hector Prieto', 'Nora Singh' ),
			'Weekly sync, June 9'   => array( 'Hector Prieto', 'Nora Singh' ),
			'Relation polish retro' => array( 'Hector Prieto', 'Miguel Fonseca' ),
		);
	}

	/**
	 * Ensures a bidirectional relation field pair exists.
	 *
	 * @param int    $source_collection_id Source collection ID.
	 * @param string $source_title         Source relation field title.
	 * @param int    $target_collection_id Target collection ID.
	 * @param string $reverse_title        Reverse relation field title.
	 * @param bool   $source_multiple      Whether source accepts multiple rows.
	 * @param bool   $reverse_multiple     Whether reverse accepts multiple rows.
	 * @return array{source_id:int,reverse_id:int}
	 */
	private function ensure_relation_pair(
		int $source_collection_id,
		string $source_title,
		int $target_collection_id,
		string $reverse_title,
		bool $source_multiple,
		bool $reverse_multiple
	): array {
		$source_id  = $this->ensure_field_post( $source_collection_id, $source_title );
		$reverse_id = (int) get_post_meta( $source_id, 'relation_reverse_field_id', true );

		if ( $reverse_id < 1 || Field::POST_TYPE !== get_post_type( $reverse_id ) ) {
			$reverse_id = $this->ensure_field_post( $target_collection_id, $reverse_title );
		}

		$this->update_relation_field_meta(
			$source_id,
			$target_collection_id,
			$reverse_id,
			$source_multiple
		);
		$this->update_relation_field_meta(
			$reverse_id,
			$source_collection_id,
			$source_id,
			$reverse_multiple
		);

		$this->log(
			sprintf(
				"Seeded relation '%s' (ID %d) <-> '%s' (ID %d).",
				$source_title,
				$source_id,
				$reverse_title,
				$reverse_id
			)
		);

		return array(
			'source_id'  => $source_id,
			'reverse_id' => $reverse_id,
		);
	}

	private function update_relation_field_meta(
		int $field_id,
		int $related_collection_id,
		int $reverse_id,
		bool $multiple
	): void {
		update_post_meta( $field_id, 'type', 'relation' );
		update_post_meta( $field_id, 'related_collection_id', (string) $related_collection_id );
		update_post_meta( $field_id, 'relation_reverse_field_id', (string) $reverse_id );
		update_post_meta( $field_id, 'relation_multiple', $multiple ? '1' : '0' );
	}

	private function ensure_rollup_field(
		int $collection_id,
		string $title,
		int $relation_field_id,
		int $target_field_id,
		string $aggregator
	): int {
		$field_id = $this->ensure_field_post( $collection_id, $title );

		update_post_meta( $field_id, 'type', 'rollup' );
		update_post_meta( $field_id, 'rollup_relation_field_id', (string) $relation_field_id );
		update_post_meta( $field_id, 'rollup_aggregator', $aggregator );
		$this->delete_rollup_target_meta( $field_id );

		if ( $target_field_id > 0 ) {
			update_post_meta( $field_id, 'rollup_target_field_id', (string) $target_field_id );
			foreach ( $this->rollup_target_meta( $target_field_id ) as $key => $value ) {
				update_post_meta( $field_id, $key, wp_slash( $value ) );
			}
		} else {
			delete_post_meta( $field_id, 'rollup_target_field_id' );
		}

		$this->log(
			sprintf(
				"Seeded rollup '%s' (ID %d, aggregator: %s).",
				$title,
				$field_id,
				$aggregator
			)
		);

		return $field_id;
	}

	/**
	 * Copies target display metadata onto a seeded rollup field.
	 *
	 * @param int $target_field_id Target field post ID.
	 * @return array<string,string>
	 */
	private function rollup_target_meta( int $target_field_id ): array {
		$target_type = (string) get_post_meta( $target_field_id, 'type', true );
		$meta        = array();

		if ( '' !== $target_type ) {
			$meta['rollup_target_type'] = $target_type;
		}

		foreach (
			array(
				'options'               => 'rollup_target_options',
				'number_format'         => 'rollup_target_number_format',
				'date_format'           => 'rollup_target_date_format',
				'related_collection_id' => 'rollup_target_related_collection_id',
				'relation_multiple'     => 'rollup_target_relation_multiple',
			) as $source_key => $rollup_key
		) {
			$value = get_post_meta( $target_field_id, $source_key, true );
			if ( '' !== $value && null !== $value ) {
				$meta[ $rollup_key ] = (string) $value;
			}
		}

		return $meta;
	}

	private function delete_rollup_target_meta( int $field_id ): void {
		foreach (
			array(
				'rollup_target_type',
				'rollup_target_options',
				'rollup_target_number_format',
				'rollup_target_date_format',
				'rollup_target_related_collection_id',
				'rollup_target_relation_multiple',
			) as $meta_key
		) {
			delete_post_meta( $field_id, $meta_key );
		}
	}

	private function ensure_field_post( int $collection_id, string $title ): int {
		$field_id = $this->find_attached_field(
			$title,
			get_post_meta( $collection_id, 'cortext_fields', false )
		);

		if ( $field_id ) {
			return $field_id;
		}

		$field_id = wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_title'  => $title,
				'post_status' => 'private',
			),
			true
		);

		if ( is_wp_error( $field_id ) ) {
			$this->error( "Failed to create field '{$title}': " . $field_id->get_error_message() );
		}

		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		$this->log( "Created field '{$title}' (ID {$field_id})." );

		return (int) $field_id;
	}

	/**
	 * Rewrites the `fields` meta on a collection so attached fields appear
	 * in the requested order, with any unlisted titles preserved at the end.
	 * Field titles not present on the collection are silently skipped, so
	 * callers can pass a single canonical order even when a collection
	 * doesn't grant every field (compact mode, future opt-outs).
	 *
	 * @param int           $collection_id Collection post ID.
	 * @param array<string> $title_order   Canonical title order, top to bottom.
	 */
	private function reorder_collection_fields_by_titles( int $collection_id, array $title_order ): void {
		$by_title = $this->attached_fields_by_title( $collection_id );
		if ( ! $by_title ) {
			return;
		}

		$ordered_ids   = array();
		$ordered_index = array();
		foreach ( $title_order as $title ) {
			$title = (string) $title;
			if ( isset( $by_title[ $title ] ) ) {
				$ordered_ids[]                        = (int) $by_title[ $title ];
				$ordered_index[ $by_title[ $title ] ] = true;
			}
		}

		// Preserve any field titles the canonical order didn't mention so
		// the seeder doesn't accidentally drop new fields a future spec adds.
		foreach ( $by_title as $title => $field_id ) {
			if ( ! isset( $ordered_index[ $field_id ] ) ) {
				$ordered_ids[] = (int) $field_id;
			}
		}

		delete_post_meta( $collection_id, 'cortext_fields' );
		foreach ( $ordered_ids as $field_id ) {
			add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		}
	}

	/**
	 * Canonical column order per collection slug. Lead with the field a
	 * reader most likely scans for (Author for a book, Artist for an album,
	 * Status for a task), follow with the spec-level fields, then rollups,
	 * and trail with metadata fields. Unlisted titles are appended at the
	 * end by `reorder_collection_fields_by_titles`.
	 *
	 * @return array<string,array<int,string>>
	 */
	private function canonical_column_orders(): array {
		return array(
			'authors'         => array(
				'Country',
				'Era',
				'Born',
				'Genres',
				'Books',
				'Book count',
				'Latest book',
				'Average rating',
				'Book genres',
				'Website',
				'Notes',
			),
			'publishers'      => array(
				'Country',
				'Founded',
				'Focus',
				'Books',
				'Catalog count',
				'Latest publication',
				'Catalog genres',
				'Website',
				'Notes',
			),
			'books'           => array(
				'Author',
				'Publisher',
				'Year',
				'Genre',
				'Pages',
				'Reading time',
				'Rating',
				'Read?',
				'Status',
				'Notes',
			),
			'musicians'       => array(
				'Photos',
				'Country',
				'Active since',
				'Genres',
				'Albums',
				'Album count',
				'Latest release',
				'Album genres',
				'Website',
				'Notes',
			),
			'labels'          => array(
				'Country',
				'Founded',
				'Focus',
				'Albums',
				'Release count',
				'Latest release',
				'Release genres',
				'Website',
				'Notes',
			),
			'albums'          => array(
				'Artist',
				'Label',
				'Year',
				'Genre',
				'Format',
				'Length',
				'Tracks',
				'Track count',
				'Runtime',
				'Track moods',
				'Favorite?',
				'Notes',
			),
			'tracks'          => array(
				'Album',
				'Track #',
				'Duration',
				'Mood',
				'Favorite?',
				'Notes',
			),
			'people'          => array(
				'Role',
				'Team',
				'Capacity',
				'Owned projects',
				'Owned project count',
				'Assigned tasks',
				'Assigned task count',
				'Recommendations',
				'Meetings',
				'Email',
				'Location',
				'Notes',
			),
			'projects'        => array(
				'Status',
				'Owner',
				'Priority',
				'Tasks',
				'Task count',
				'Task effort',
				'Progress',
				'Budget',
				'Kickoff',
				'Due',
				'Latest task due',
				'Task statuses',
				'Task due range',
				'Tags',
				'Blocked?',
				'Project URL',
				'Notes',
			),
			'tasks'           => array(
				'Status',
				'Project',
				'Assignee',
				'Type',
				'Effort',
				'Due',
				'Reminder',
				'Tags',
				'Done?',
				'URL',
				'Notes',
			),
			'recommendations' => array(
				'Recommended by',
				'Why',
				'Added on',
			),
			'meetings'        => array(
				'Date',
				'Length (minutes)',
				'Type',
				'Attendees',
			),
		);
	}

	/**
	 * Returns attached field IDs keyed by post title.
	 *
	 * @param int $collection_id Collection post ID.
	 * @return array<string,int>
	 */
	private function attached_fields_by_title( int $collection_id ): array {
		$fields = array();
		foreach ( get_post_meta( $collection_id, 'cortext_fields', false ) as $field_id ) {
			$field = get_post( (int) $field_id );
			if ( $field && Field::POST_TYPE === $field->post_type ) {
				$fields[ $field->post_title ] = (int) $field->ID;
			}
		}
		return $fields;
	}

	/**
	 * Replaces a seeded relation value by matching row titles.
	 *
	 * @param string   $source_slug   Source collection slug.
	 * @param string   $source_title  Source row title.
	 * @param int      $field_id      Source relation field ID.
	 * @param string[] $target_titles Target row titles.
	 */
	private function set_relation_by_titles(
		string $source_slug,
		string $source_title,
		int $field_id,
		array $target_titles
	): void {
		$source_id = $this->entry_id_by_title( $source_slug, $source_title );
		if ( $source_id < 1 ) {
			$this->warning( "Could not seed relation for missing row '{$source_title}'." );
			return;
		}

		$target_collection_id = (int) get_post_meta( $field_id, 'related_collection_id', true );
		$target_slug          = (string) get_post_meta( $target_collection_id, 'cortext_seed_slug', true );
		$target_ids           = array();

		foreach ( $target_titles as $target_title ) {
			$target_id = $this->entry_id_by_title( $target_slug, $target_title );
			if ( $target_id < 1 ) {
				$this->warning( "Could not seed relation target '{$target_title}'." );
				continue;
			}
			$target_ids[] = $target_id;
		}

		$result = Relations::sync_relation_value( $source_id, $field_id, $target_ids );
		if ( is_wp_error( $result ) ) {
			$this->warning(
				sprintf(
					"Could not seed relation for '%s': %s",
					$source_title,
					$result->get_error_message()
				)
			);
		}
	}

	private function entry_id_by_title( string $collection_slug, string $title ): int {
		if ( '' === $collection_slug ) {
			return 0;
		}

		$collections = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => self::SEED_LOOKUP_POST_STATUSES,
				// phpcs:ignore WordPress.DB.SlowDBQuery
				'meta_key'    => 'cortext_seed_slug',
				// phpcs:ignore WordPress.DB.SlowDBQuery
				'meta_value'  => $collection_slug,
				'numberposts' => 1,
				'fields'      => 'ids',
			)
		);
		if ( ! $collections ) {
			return 0;
		}
		$term_id = Relations::trait_term_id_for_collection( (int) $collections[0] );
		if ( $term_id < 1 ) {
			return 0;
		}

		$entries = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => self::SEED_LOOKUP_POST_STATUSES,
				'title'       => $title,
				'numberposts' => 1,
				'fields'      => 'ids',
				'tax_query'   => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => array( $term_id ),
					),
				),
			)
		);

		return $entries ? (int) $entries[0] : 0;
	}

	/**
	 * Page and row templates to start documents from.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	private function template_specs(): array {
		return array(
			array(
				'kind'    => Templates::KIND_ROW,
				'slug'    => 'tasks',
				'title'   => 'Bug report',
				'values'  => array(
					'Type'   => 'Bug',
					'Status' => 'Todo',
				),
				'content' => array(
					// Each `{Property}` becomes a reference that new rows fill in.
					$this->paragraph( 'Status {Status}, due {Due}, assigned to {Assignee}.' ),
					// Links to each new bug's own URL.
					$this->bound_button( 'Open the page', 'URL' ),
					$this->heading( 'Steps to reproduce' ),
					$this->list_block( array( 'Open the page', 'Click the button', 'See the error' ), true ),
					$this->heading( 'Expected' ),
					$this->paragraph( 'What should happen.' ),
					$this->heading( 'Actual' ),
					$this->paragraph( 'What happens instead.' ),
				),
			),
			array(
				'kind'    => Templates::KIND_ROW,
				'slug'    => 'tasks',
				'title'   => 'Feature request',
				'values'  => array(
					'Type'   => 'Feature',
					'Status' => 'Todo',
				),
				'content' => array(
					$this->heading( 'Goal' ),
					$this->paragraph( 'Who needs this, and what it lets them do.' ),
					$this->heading( 'Done when' ),
					$this->list_block( array( 'It works for the people in the goal', 'The docs explain it' ) ),
				),
			),
			// Tasks has enough templates to reorder in its New menu.
			array(
				'kind'    => Templates::KIND_ROW,
				'slug'    => 'tasks',
				'title'   => 'Chore',
				'values'  => array(
					'Type'   => 'Chore',
					'Status' => 'Todo',
				),
				'content' => array(
					$this->paragraph( 'What needs doing, and why now.' ),
					$this->list_block( array( 'First step', 'Second step' ), true ),
				),
			),
			array(
				'kind'    => Templates::KIND_ROW,
				'slug'    => 'tasks',
				'title'   => 'Research spike',
				'values'  => array(
					'Type'   => 'Research',
					'Status' => 'Todo',
				),
				'content' => array(
					$this->heading( 'Question' ),
					$this->paragraph( 'What we want to find out, and by when.' ),
					$this->heading( 'Findings' ),
					$this->paragraph( 'What we learned, with links.' ),
				),
			),
			array(
				'kind'    => Templates::KIND_ROW,
				'slug'    => 'meetings',
				'title'   => 'Weekly sync',
				// New in Meetings starts from the agenda.
				'default' => true,
				'values'  => array( 'Type' => 'Weekly sync' ),
				'content' => array(
					$this->heading( 'Agenda' ),
					$this->list_block( array( 'What shipped', 'What is blocked', 'What is next' ) ),
					$this->heading( 'Decisions' ),
					$this->paragraph( 'Write down anything the team agreed on.' ),
					$this->heading( 'Action items' ),
					$this->list_block( array( 'Who does what, by when' ) ),
				),
			),
			array(
				'kind'    => Templates::KIND_ROW,
				'slug'    => 'authors',
				'title'   => 'Author profile',
				'values'  => array(),
				'content' => array(
					$this->heading( 'Bio' ),
					$this->paragraph( 'Where they grew up and what they write about.' ),
					$this->heading( 'Best known for' ),
					$this->list_block( array( 'Their most read book' ) ),
				),
			),
			array(
				'kind'    => Templates::KIND_PAGE,
				'title'   => 'Project brief',
				'content' => array(
					$this->heading( 'Goal' ),
					$this->paragraph( 'The problem this project solves, in one or two sentences.' ),
					$this->heading( 'Scope' ),
					$this->list_block( array( 'In', 'Out' ) ),
					$this->heading( 'Timeline' ),
					$this->paragraph( 'Key dates and who owns each one.' ),
				),
			),
			array(
				'kind'    => Templates::KIND_PAGE,
				'title'   => 'Decision record',
				'content' => array(
					$this->heading( 'Context' ),
					$this->paragraph( 'What made this decision necessary.' ),
					$this->heading( 'Decision' ),
					$this->paragraph( 'What we chose, and the options we left out.' ),
					$this->heading( 'Consequences' ),
					$this->paragraph( 'What changes because of it.' ),
				),
			),
		);
	}

	/**
	 * Seeds the templates in `template_specs()`, in the New menus in the order
	 * listed. Skips a template that already exists, matched by kind,
	 * collection and title.
	 *
	 * @param array<string,int> $collection_ids Seeded collections by slug.
	 */
	private function seed_templates( array $collection_ids ): void {
		$created = 0;
		$orders  = array();
		foreach ( $this->template_specs() as $spec ) {
			$collection_id = 0;
			if ( Templates::KIND_ROW === $spec['kind'] ) {
				$collection_id = (int) ( $collection_ids[ $spec['slug'] ] ?? 0 );
				if ( $collection_id < 1 ) {
					continue;
				}
			}
			$menu_key            = $spec['kind'] . ':' . $collection_id;
			$orders[ $menu_key ] = ( $orders[ $menu_key ] ?? -1 ) + 1;
			if ( $this->find_template( $spec['kind'], $collection_id, $spec['title'] ) > 0 ) {
				continue;
			}

			$template_id = wp_insert_post(
				wp_slash(
					array(
						'post_type'    => Template::POST_TYPE,
						'post_status'  => 'private',
						'post_title'   => $spec['title'],
						'menu_order'   => $orders[ $menu_key ],
						'post_content' => $this->with_property_bindings(
							$this->with_property_references( $this->page_content( $spec['content'] ), $collection_id ),
							$collection_id
						),
						'meta_input'   => array(
							Template::META_KIND          => $spec['kind'],
							Template::META_COLLECTION_ID => $collection_id,
							Template::META_FIELD_VALUES  => $this->template_field_values( $collection_id, $spec['values'] ?? array() ),
						) + ( empty( $spec['default'] ) ? array() : array( Template::META_IS_DEFAULT => '1' ) ),
					)
				),
				true
			);
			if ( is_wp_error( $template_id ) ) {
				$this->warning( "Could not seed the '{$spec['title']}' template: " . $template_id->get_error_message() );
				continue;
			}
			++$created;
		}

		if ( $created > 0 ) {
			$this->log( sprintf( 'Seeded %d templates.', $created ) );
		}
	}

	/**
	 * Turns each `{Property}` in a row template's content into a reference to
	 * that property of the collection, saved as the editor saves one in a
	 * template: the property's name, faded. Names the collection doesn't have
	 * stay as text.
	 *
	 * @param string $content       Template content.
	 * @param int    $collection_id Collection the template is for.
	 */
	private function with_property_references( string $content, int $collection_id ): string {
		if ( $collection_id < 1 ) {
			return $content;
		}
		$ids_by_title = $this->attached_fields_by_title( $collection_id );
		return (string) preg_replace_callback(
			'/\{([^{}]+)\}/',
			static fn( array $matches ): string => isset( $ids_by_title[ $matches[1] ] )
				? sprintf(
					'<span class="cortext-property" data-crtxt-property="%d" data-crtxt-empty="true">%s</span>',
					$ids_by_title[ $matches[1] ],
					esc_html( $matches[1] )
				)
				: $matches[0],
			$content
		);
	}

	/**
	 * A button whose link is one of the row's properties, for a row template.
	 * `with_property_bindings()` swaps the property's name for its ID.
	 *
	 * @param string $text     Button text.
	 * @param string $property Name of the property the link comes from.
	 */
	private function bound_button( string $text, string $property ): string {
		$attributes = array(
			'metadata' => array(
				'bindings' => array(
					'url' => array(
						'source' => PropertyBindings::SOURCE,
						'args'   => array( 'key' => self::BOUND_PROPERTY_PREFIX . $property ),
					),
				),
			),
		);
		return sprintf(
			'<!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button %s --><div class="wp-block-button"><a class="wp-block-button__link wp-element-button">%s</a></div><!-- /wp:button --></div><!-- /wp:buttons -->',
			wp_json_encode( $attributes, JSON_UNESCAPED_SLASHES ),
			esc_html( $text )
		);
	}

	/**
	 * Points each binding from `bound_button()` at the property of the
	 * collection with that name. A name the collection doesn't have leaves
	 * the block unbound.
	 *
	 * @param string $content       Template content.
	 * @param int    $collection_id Collection the template is for.
	 */
	private function with_property_bindings( string $content, int $collection_id ): string {
		if ( ! str_contains( $content, self::BOUND_PROPERTY_PREFIX ) ) {
			return $content;
		}
		$ids_by_title = $collection_id > 0 ? $this->attached_fields_by_title( $collection_id ) : array();
		$blocks       = parse_blocks( $content );
		$resolve      = static function ( array $block ) use ( &$resolve, $ids_by_title ): array {
			foreach ( $block['attrs']['metadata']['bindings'] ?? array() as $attribute => $binding ) {
				$key = (string) ( $binding['args']['key'] ?? '' );
				if ( ! str_starts_with( $key, self::BOUND_PROPERTY_PREFIX ) ) {
					continue;
				}
				$title = substr( $key, strlen( self::BOUND_PROPERTY_PREFIX ) );
				if ( isset( $ids_by_title[ $title ] ) ) {
					$block['attrs']['metadata']['bindings'][ $attribute ]['args']['key'] = (string) $ids_by_title[ $title ];
				} else {
					unset( $block['attrs']['metadata']['bindings'][ $attribute ] );
				}
			}
			if ( isset( $block['attrs']['metadata'] ) && empty( $block['attrs']['metadata']['bindings'] ) ) {
				unset( $block['attrs']['metadata']['bindings'] );
				if ( empty( $block['attrs']['metadata'] ) ) {
					unset( $block['attrs']['metadata'] );
				}
			}
			$block['innerBlocks'] = array_map( $resolve, $block['innerBlocks'] );
			return $block;
		};
		return serialize_blocks( array_map( $resolve, $blocks ) );
	}

	private function find_template( string $kind, int $collection_id, string $title ): int {
		$templates = get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
			)
		);
		foreach ( $templates as $template_id ) {
			$template_id = (int) $template_id;
			if (
				get_post_field( 'post_title', $template_id ) === $title
				&& (string) get_post_meta( $template_id, Template::META_KIND, true ) === $kind
				&& (int) get_post_meta( $template_id, Template::META_COLLECTION_ID, true ) === $collection_id
			) {
				return $template_id;
			}
		}
		return 0;
	}

	/**
	 * Turns property titles into the `field-<id>` keys a template stores.
	 * Titles the collection doesn't have are left out.
	 *
	 * @param int                 $collection_id Collection the template is for.
	 * @param array<string,mixed> $values        Values by property title.
	 * @return array<string,mixed>
	 */
	private function template_field_values( int $collection_id, array $values ): array {
		if ( $collection_id < 1 || array() === $values ) {
			return array();
		}
		$ids_by_title = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			$ids_by_title[ (string) get_post_field( 'post_title', (int) $field_id ) ] = (int) $field_id;
		}
		$field_values = array();
		foreach ( $values as $title => $value ) {
			if ( isset( $ids_by_title[ $title ] ) ) {
				$field_values[ 'field-' . $ids_by_title[ $title ] ] = $value;
			}
		}
		return $field_values;
	}

	private function register_collection_entries( int $collection_id ): void {
		// No-op in the universal-document model. The single `crtxt_document`
		// CPT is registered on `init`; rows are assigned to a collection via
		// the `crtxt_trait` taxonomy.
		unset( $collection_id );
	}

	private function reset(): void {
		// 1. Delete entries for each collection.
		$collections = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'meta_query'  => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'     => 'cortext_fields',
						'compare' => 'EXISTS',
					),
				),
			)
		);

		foreach ( $collections as $collection ) {
			$entries = get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'any',
					'numberposts' => -1,
					'fields'      => 'ids',
					'tax_query'   => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
						array(
							'taxonomy' => TraitTaxonomy::TAXONOMY,
							'field'    => 'term_id',
							'terms'    => array( Relations::trait_term_id_for_collection( (int) $collection->ID ) ),
						),
					),
				)
			);

			foreach ( $entries as $entry_id ) {
				wp_delete_post( $entry_id, true );
			}

			if ( $entries ) {
				$this->log( sprintf( 'Deleted %d entries from "%s".', count( $entries ), $collection->post_title ) );
			}
		}

		// 2. Delete all fields.
		$fields = get_posts(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
			)
		);

		foreach ( $fields as $field_id ) {
			wp_delete_post( $field_id, true );
		}

		if ( $fields ) {
			$this->log( sprintf( 'Deleted %d fields.', count( $fields ) ) );
		}

		// 3. Delete all collections.
		foreach ( $collections as $collection ) {
			wp_delete_post( $collection->ID, true );
		}

		if ( $collections ) {
			$this->log( sprintf( 'Deleted %d collections.', count( $collections ) ) );
		}

		// 4. Delete all pages, including trashed ones. WP_Query's 'any'
		// excludes internal statuses like 'trash', so list them explicitly.
		$pages = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => array( 'draft', 'private', 'publish', 'pending', 'future', 'trash', Documents::STATUS_ARCHIVED ),
				'numberposts' => -1,
				'fields'      => 'ids',
			)
		);

		foreach ( $pages as $page_id ) {
			wp_delete_post( (int) $page_id, true );
		}

		if ( $pages ) {
			$this->log( sprintf( 'Deleted %d pages.', count( $pages ) ) );
		}

		// 5. Delete all templates.
		$templates = get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
			)
		);

		foreach ( $templates as $template_id ) {
			wp_delete_post( (int) $template_id, true );
		}

		if ( $templates ) {
			$this->log( sprintf( 'Deleted %d templates.', count( $templates ) ) );
		}

		if ( delete_metadata( 'user', 0, self::WORKSPACE_HOME_META_KEY, '', true ) ) {
			$this->log( 'Deleted workspace home preferences.' );
		}

		if ( delete_metadata( 'user', 0, self::FAVORITES_META_KEY, '', true ) ) {
			$this->log( 'Deleted sidebar favorites.' );
		}

		$this->success( 'Reset complete.' );
	}

	/**
	 * Finds a field by title among IDs already attached to a collection.
	 *
	 * @param string $title     The field title to search for.
	 * @param array  $field_ids Array of field post IDs to search within.
	 */
	private function find_attached_field( string $title, array $field_ids ): ?int {
		foreach ( $field_ids as $field_id ) {
			$field = get_post( (int) $field_id );
			if ( $field && $field->post_title === $title ) {
				return $field->ID;
			}
		}
		return null;
	}
}
