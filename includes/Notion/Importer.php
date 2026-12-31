<?php
/**
 * Server-side Notion → Cortext importer.
 *
 * The controller drives it in steps:
 *   - `find_collection`: the collection an earlier import of the same data
 *     source created, if any.
 *   - `create_collection` / `update_collection`: create the collection
 *     document and its per-property fields, or add the properties Notion
 *     gained since and refresh their options. Notion UUIDs are stored in
 *     postmeta so a later import can find what it brought in.
 *   - `create_relations`: once every collection of an import exists,
 *     creates the relation pairs between them, and with collections earlier
 *     imports made of the data sources they point to.
 *   - `create_rollups`: then creates the rollups that read through those
 *     relations, leaving for last the ones that read a formula still to
 *     come.
 *   - `create_formulas`: creates the formulas, translated when Cortext can
 *     run them and as their calculated values otherwise.
 *   - `create_page`: creates a document in the page tree for a standalone
 *     Notion page, under the document its Notion parent became.
 *   - `import_rows`: takes a batch of Notion `/query` results and creates
 *     or updates the row documents tagged with the collection's trait term,
 *     with their property values mapped to `field-<id>` postmeta.
 *   - `import_relation`: once every row exists, links a row to the rows
 *     its Notion relation points to.
 *   - `import_content`: takes a page's or row's fetched Notion block tree
 *     and writes it as the document's body, after the header blocks, when
 *     it changed.
 *   - `retire_missing_rows`: takes the rows Notion no longer has out of the
 *     collection, to Trash when they live nowhere else.
 *
 * When a database or page is imported again, what came from Notion follows
 * Notion: its titles, values and bodies are written again. Properties, rows
 * and pages added in Cortext have no Notion id, so no import touches them.
 *
 * Everything is a `crtxt_document`: a collection is a document designated by
 * its mirror term in the `crtxt_trait` taxonomy (its schema lives in
 * `cortext_fields`), and a row is a document tagged with that term (its values
 * live in `field-<id>` meta). Creation routes through `Documents::save` and
 * `Field::save`, and relations through the fields endpoint, so the importer
 * never reimplements the document/field write paths.
 *
 * Field mapping is intentionally conservative: properties with no match
 * are skipped and recorded in the import's `Report`, like rows that fail to
 * save, people as person properties (site users matched by email, the
 * rest as guests), unique IDs as ID properties that keep Notion's numbers,
 * and files as copies in the media library. The times a page was created
 * and last edited in Notion become the document's own dates, which Created
 * and Last edited show. Breadcrumbs on the collection (data-source id) and
 * on each field (Notion property id + original Notion type) let a future
 * pass enrich the schema without a re-import.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\DataView;
use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Editor\DocumentCoverBlock;
use Cortext\Editor\DocumentIconBlock;
use Cortext\Editor\DocumentPropertiesBlock;
use Cortext\FieldValues\DateTimeValue;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\FieldValues\FieldValueStore;
use Cortext\Fields\FieldDefaults;
use Cortext\Fields\DateValue;
use Cortext\Fields\OptionGroups;
use Cortext\Fields\UniqueIdField;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\TextValue;
use Cortext\Formula\Compiler;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\Import\Report;
use Cortext\Mention\People;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Relations;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Templates;
use WP_Error;
use WP_User;

final class Importer {

	public const META_COLLECTION_DS_ID    = 'cortext_notion_data_source_id';
	public const META_COLLECTION_DB_ID    = 'cortext_notion_parent_database_id';
	public const META_COLLECTION_IMPORTED = 'cortext_notion_imported_at';
	public const META_FIELD_PROPERTY_ID   = 'cortext_notion_property_id';
	public const META_FIELD_NOTION_TYPE   = 'cortext_notion_type';
	public const META_ROW_PAGE_ID         = 'cortext_notion_page_id';

	/**
	 * Set on a date property once an import made it a date and time, so one
	 * turned back into a plain date in Cortext stays that way. `changing`
	 * until its values are rewritten, `1` after.
	 */
	public const META_FIELD_TIMED = '_cortext_notion_timed';

	/**
	 * How the ids a source makes up for rows it can't name start; no Notion
	 * id looks like one. Such a row is found again by its title, which its
	 * id comes from, and it's never taken for one Notion deleted, since the
	 * source can't tell.
	 */
	public const MADE_UP_ID_PREFIX = 'made-up-';

	/*
	 * Bookkeeping for importing again. Nothing in it is particular to
	 * Notion, so the keys aren't either and any other source can keep the
	 * same records.
	 */

	/** Import run the collection or imported page was last started with. */
	public const META_COLLECTION_RUN = '_cortext_sync_current_run';

	/** Import run that last saw the row, page or collection in its source. */
	public const META_ROW_SYNC_RUN = '_cortext_sync_run';

	/**
	 * Import that brought the document in: the collection for a row, and
	 * the page the import started from for a page or collection in its
	 * tree (the innermost one, when a page in the tree was imported on its
	 * own too). Only that import, or the import of a page around it, takes
	 * the document out when its source no longer has it.
	 */
	public const META_SYNC_OWNER = '_cortext_sync_owner';

	/** When the row was last edited in its source, as of the last import. */
	public const META_ROW_EDITED_TIME = '_cortext_source_edited_time';

	/**
	 * Most people Notion gives in a row's property. It says nothing when
	 * there are more.
	 */
	private const NOTION_PEOPLE_LIMIT = 25;

	/** The source's edit time the row's body was fetched at. */
	public const META_ROW_CONTENT_TIME = '_cortext_source_content_time';

	/**
	 * Set on a row whose body holds pages or databases, so its body is
	 * fetched again on every import: editing what's inside doesn't change
	 * the row's own edit time.
	 */
	public const META_ROW_HOLDS_DOCUMENTS = '_cortext_source_holds_documents';

	/** Hash of the body last brought in from the source. */
	public const META_ROW_CONTENT_HASH = '_cortext_source_content_hash';

	/**
	 * Hash of the single view a collection was made with, or that an import
	 * wrote on it before named views, to tell whether it was changed in
	 * Cortext since.
	 */
	public const META_COLLECTION_VIEW_HASH = '_cortext_source_view_hash';

	/**
	 * The Notion views a collection holds, each `{ id, slug, hash }`: the
	 * Notion view id, the slug of the named view it became and the hash of
	 * that view as an import last wrote it, to tell whether it was changed
	 * in Cortext since.
	 */
	public const META_COLLECTION_VIEWS = '_cortext_source_views';

	/**
	 * The Notion templates an import made a collection's templates from, as
	 * the edit time each had, by Notion page id. One that's here without a
	 * template was deleted in Cortext, and stays so.
	 */
	public const META_COLLECTION_TEMPLATES = '_cortext_source_templates';

	/**
	 * Keys of a data view an import of a Notion view sets.
	 */
	private const IMPORTED_VIEW_KEYS = array( 'type', 'fields', 'fieldsByType', 'sort', 'filters', 'groupBy', 'mediaField' );

	/**
	 * The layout settings an import writes for each layout type, so a
	 * reimport can tell when they were changed in Cortext.
	 */
	private const IMPORTED_LAYOUT_KEYS = array(
		'board'    => array( 'groupField', 'statusColumns' ),
		'calendar' => array( 'dateField', 'scale' ),
	);

	/**
	 * Notion property types created once every collection of an import
	 * exists, since they read another collection or another property
	 * created then.
	 */
	public const PROPERTIES_PHASE_TYPES = array( 'relation', 'rollup', 'formula' );

	/**
	 * Cortext rollup aggregator for each Notion rollup function Cortext
	 * can calculate. The rest, like `count_per_group`, aren't imported.
	 */
	private const ROLLUP_AGGREGATORS = array(
		'count'             => 'count',
		'count_values'      => 'count_values',
		'unique'            => 'count_unique',
		'show_unique'       => 'show_unique',
		'show_original'     => 'show_original',
		'empty'             => 'empty',
		'not_empty'         => 'not_empty',
		'percent_empty'     => 'percent_empty',
		'percent_not_empty' => 'percent_not_empty',
		'checked'           => 'checked',
		'unchecked'         => 'unchecked',
		'percent_checked'   => 'percent_checked',
		'percent_unchecked' => 'percent_unchecked',
		'sum'               => 'sum',
		'average'           => 'avg',
		'median'            => 'median',
		'min'               => 'min',
		'max'               => 'max',
		'range'             => 'range',
		'earliest_date'     => 'earliest',
		'latest_date'       => 'latest',
		'date_range'        => 'date_range',
	);

	/**
	 * Rollups that came in as values during this request, which the rollups
	 * after the formulas don't try again.
	 *
	 * @var array<int,true>
	 */
	private array $rollups_as_values = array();

	/**
	 * Documents found by Notion id during this request.
	 *
	 * @var array<string,int>
	 */
	private array $imported_documents = array();

	/**
	 * Rows from the last `import_rows` batch whose icon (other than an
	 * emoji) or cover still has to be brought in.
	 *
	 * @var int[]
	 */
	private array $rows_needing_identity = array();

	/**
	 * How many links the last relation written left out.
	 *
	 * @var int
	 */
	private int $links_left_out = 0;

	/**
	 * Links of the last batch of rows, waiting for every row to exist.
	 *
	 * @var array[]
	 */
	private array $pending_links = array();

	/**
	 * Files values of the last batch of rows with files not yet in the
	 * media library.
	 *
	 * @var array[]
	 */
	private array $pending_files = array();

	/**
	 * Client to ask Notion for the email of users mentioned in content.
	 *
	 * @var Client|null
	 */
	private ?Client $users_client = null;

	/**
	 * Emails looked up in Notion, by user id; '' when it doesn't share one.
	 *
	 * @var array<string,string>
	 */
	private array $user_emails = array();

	/**
	 * The one member each display name belongs to, or null, by lowercased
	 * name. Rows repeat the same people, so each name is looked up once.
	 *
	 * @var array<string,WP_User|null>
	 */
	private array $members_by_name = array();

	/**
	 * Build a Cortext collection from a Notion data-source object.
	 *
	 * Creates the document, its per-property fields, then designates it a
	 * collection by attaching the field schema (which seeds the mirror trait
	 * term and the locked data-view body).
	 *
	 * @param array  $data_source The full `/data_sources/{id}` payload.
	 * @param Report $report      Collects the properties that can't come
	 *                            across.
	 * @param int    $parent_id   Document to nest the collection under, 0
	 *                            for the top of the page tree.
	 * @return int|WP_Error       Collection document ID or error.
	 */
	public function create_collection( array $data_source, Report $report, int $parent_id = 0 ) {
		$title     = $this->data_source_title( $data_source );
		$documents = new Documents();

		$collection_id = $documents->save(
			array(
				'title'  => $title,
				'status' => 'private',
				'parent' => $parent_id,
				'meta'   => array(
					self::META_COLLECTION_DS_ID    => (string) ( $data_source['id'] ?? '' ),
					self::META_COLLECTION_DB_ID    => (string) ( $data_source['parent']['database_id'] ?? '' ),
					self::META_COLLECTION_IMPORTED => gmdate( 'c' ),
				),
			)
		);

		if ( $collection_id instanceof WP_Error ) {
			return $collection_id;
		}

		// Per-property field creation. Order matches the source payload,
		// which Notion documents as schema-creation order.
		$field_ids = array();
		foreach ( ( $data_source['properties'] ?? array() ) as $name => $prop ) {
			if ( ! is_array( $prop ) ) {
				continue;
			}
			$field_id = $this->create_field( (int) $collection_id, (string) $name, $prop );
			if ( $field_id instanceof WP_Error ) {
				$this->discard_partial_collection( (int) $collection_id, $field_ids );
				return $field_id;
			}
			if ( $field_id > 0 ) {
				$field_ids[] = $field_id;
			} else {
				$this->report_unsupported_property( $report, (int) $collection_id, (string) $name, $prop );
			}
		}

		// Designate the document a collection. Passing `fields` (even an empty
		// list) creates the mirror trait term and seeds the data-view body;
		// with fields it also writes the `cortext_fields` schema.
		$designated = $documents->save(
			array(
				'id'     => (int) $collection_id,
				'fields' => $field_ids,
			)
		);
		if ( $designated instanceof WP_Error ) {
			$this->discard_partial_collection( (int) $collection_id, $field_ids );
			return $designated;
		}
		// The default view counts as one the import wrote, so an import
		// that stops before the views phase still brings the view in next
		// time.
		update_post_meta( (int) $collection_id, self::META_COLLECTION_VIEW_HASH, self::view_hash( DataView::default_view() ) );
		$this->report_not_in_export( $report, (int) $collection_id, $data_source );

		return (int) $collection_id;
	}

	/**
	 * The collection an earlier import of this data source created, or 0.
	 * See `pick_copy` for which one when there are several.
	 * When there are several, for example from importing a page that holds
	 * the database more than once, the newest, which is the one links to
	 * the database point to. Collections in Trash don't count, so importing
	 * again starts over.
	 *
	 * @param string $data_source_id Notion data source id.
	 * @param int    $root_id        Page a page import started from, or the row it sits in, or 0.
	 */
	public function find_collection( string $data_source_id, int $root_id = 0 ): int {
		return $this->pick_copy(
			get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => array_keys( get_post_stati() ),
					'meta_key'       => self::META_COLLECTION_DS_ID, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
					'meta_value'     => $data_source_id, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
					'fields'         => 'ids',
					'orderby'        => 'ID',
					'order'          => 'DESC',
					'posts_per_page' => -1,
					'no_found_rows'  => true,
				)
			),
			$root_id
		);
	}

	/**
	 * The documents importing these Notion pages or data sources again
	 * would update, keyed by Notion id, in one query: the newest copy that
	 * isn't in Trash, as `find_page` and `find_collection` pick without a
	 * root. Ids never imported are left out.
	 *
	 * @param string[] $notion_ids Notion page or data source ids.
	 * @param bool     $pages      Whether the ids are pages in the page tree,
	 *                             rather than data sources.
	 * @return array<string,int> Document ID by Notion id.
	 */
	public function find_imported( array $notion_ids, bool $pages ): array {
		if ( array() === $notion_ids ) {
			return array();
		}
		$key        = $pages ? self::META_ROW_PAGE_ID : self::META_COLLECTION_DS_ID;
		$meta_query = array(
			array(
				'key'     => $key,
				'value'   => array_values( $notion_ids ),
				'compare' => 'IN',
			),
		);
		if ( $pages ) {
			$meta_query[] = DocumentPlacement::in_tree_meta_clause();
		}
		$posts = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array_values( array_diff( array_keys( get_post_stati() ), array( Documents::STATUS_TRASH ) ) ),
				'meta_query'     => $meta_query, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
				'orderby'        => 'ID',
				'order'          => 'DESC',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);

		$found = array();
		foreach ( $posts as $post ) {
			$notion_id = (string) get_post_meta( $post->ID, $key, true );
			if ( ! isset( $found[ $notion_id ] ) ) {
				$found[ $notion_id ] = (int) $post->ID;
			}
		}
		return $found;
	}

	/**
	 * Which of the copies earlier imports made of one Notion item an import
	 * works with. Under `$root_id`, the page a page import started from, a
	 * copy already in that tree comes first, even in Trash, where it stays;
	 * otherwise a copy that isn't in Trash; the newest of each, which is the
	 * one links point to. Without a root, a copy in Trash never counts, so
	 * importing again starts over.
	 *
	 * @param int[] $ids     Copies, newest first.
	 * @param int   $root_id Page the import started from, or the row it sits in, or 0.
	 * @return int The copy, or 0.
	 */
	private function pick_copy( array $ids, int $root_id ): int {
		$live = array();
		foreach ( array_map( 'intval', $ids ) as $id ) {
			$in_trash = Documents::STATUS_TRASH === get_post_status( $id );
			if ( $root_id > 0 && in_array( $root_id, get_post_ancestors( $id ), true ) ) {
				return $id;
			}
			if ( ! $in_trash ) {
				$live[] = $id;
			}
		}
		return $live[0] ?? 0;
	}

	/**
	 * Brings an imported collection's schema up to date with Notion: a
	 * property Notion gained becomes a new field after the existing ones,
	 * and select options are refreshed. Fields keep the name and type they
	 * have in Cortext, and a property gone from Notion keeps its field and
	 * values.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param array  $data_source   The full `/data_sources/{id}` payload.
	 * @param Report $report        Collects the properties that can't come
	 *                              across.
	 * @return int|WP_Error Collection document ID or error.
	 */
	public function update_collection( int $collection_id, array $data_source, Report $report ) {
		$field_map = $this->build_field_map( $collection_id );
		$added     = array();
		foreach ( ( $data_source['properties'] ?? array() ) as $name => $prop ) {
			if ( ! is_array( $prop ) ) {
				continue;
			}
			$prop_id = $this->decode_property_id( (string) ( $prop['id'] ?? '' ) );
			if ( isset( $field_map[ $prop_id ] ) ) {
				$this->refresh_options( $field_map[ $prop_id ]['id'], $prop );
				continue;
			}
			$field_id = $this->create_field( $collection_id, (string) $name, $prop );
			if ( $field_id instanceof WP_Error ) {
				$this->discard_fields( $added );
				return $field_id;
			}
			if ( $field_id > 0 ) {
				$added[] = $field_id;
			} else {
				$this->report_unsupported_property( $report, $collection_id, (string) $name, $prop );
			}
		}

		if ( array() !== $added ) {
			$saved = ( new Documents() )->save(
				array(
					'id'     => $collection_id,
					'fields' => array_merge( Document::collection_field_ids( $collection_id ), $added ),
				)
			);
			if ( $saved instanceof WP_Error ) {
				$this->discard_fields( $added );
				return $saved;
			}
		}

		update_post_meta( $collection_id, self::META_COLLECTION_IMPORTED, gmdate( 'c' ) );
		$this->report_not_in_export( $report, $collection_id, $data_source );

		return $collection_id;
	}

	/**
	 * Records what an export file leaves out of a collection: its views and
	 * filters, the groups of its statuses, and the pages in its folder that
	 * aren't in its list of rows.
	 *
	 * @param Report $report        The import's report.
	 * @param int    $collection_id Collection.
	 * @param array  $data_source   Data source, as the export gives it.
	 */
	private function report_not_in_export( Report $report, int $collection_id, array $data_source ): void {
		$missing = $data_source['cortext_not_in_export'] ?? null;
		if ( null === $missing ) {
			return;
		}
		$report->add( Report::VIEWS_NOT_IN_EXPORT, 'view', $collection_id );
		foreach ( $missing['status_groups'] as $name ) {
			$report->add( Report::STATUS_GROUPS_NOT_IN_EXPORT, 'status', $collection_id, 1, $name );
		}
		foreach ( $missing['rows'] as $title ) {
			$report->add( Report::ROWS_NOT_IN_EXPORT, 'row', $collection_id, 1, $title );
		}
	}

	/**
	 * Records a Notion property that has no Cortext field type. The title
	 * isn't one: it becomes the document's title. Neither are the types
	 * created once every collection exists, which may still come in, nor
	 * the ones a built-in property shows.
	 *
	 * @param Report $report        The import's report.
	 * @param int    $collection_id Collection the property belongs to.
	 * @param string $name          Property name.
	 * @param array  $prop          Notion property schema.
	 */
	private function report_unsupported_property( Report $report, int $collection_id, string $name, array $prop ): void {
		if ( self::is_unsupported_property( $prop ) ) {
			$report->add( Report::UNSUPPORTED_PROPERTY, (string) ( $prop['type'] ?? '' ), $collection_id, 1, $name );
		}
	}

	/**
	 * Whether a Notion property can't come in, because Cortext has no
	 * field type for it. The title becomes the document's title, the types
	 * created once every collection exists report for themselves, and the
	 * ones a built-in property shows aren't needed.
	 *
	 * @param array $prop Notion property schema.
	 */
	public static function is_unsupported_property( array $prop ): bool {
		$type = (string) ( $prop['type'] ?? '' );
		return null === self::cortext_type_for( $type )
			&& 'title' !== $type
			&& ! in_array( $type, self::PROPERTIES_PHASE_TYPES, true )
			&& ! isset( ViewTranslator::BUILT_IN_COLUMNS[ $type ] );
	}

	/**
	 * Adds the options a select property gained in Notion and takes the
	 * color of the ones it already has, and for a Status their group too, so
	 * an option moved between groups in Cortext goes back to Notion's. Options
	 * are matched by value, the text rows store, so one renamed in Notion
	 * comes in as a new option and options added in Cortext stay.
	 *
	 * @param int   $field_id Field ID.
	 * @param array $prop     Notion property schema.
	 */
	private function refresh_options( int $field_id, array $prop ): void {
		$type = (string) ( $prop['type'] ?? '' );
		if ( ! in_array( $type, array( 'select', 'status', 'multi_select' ), true ) ) {
			return;
		}

		$current = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		$current = is_array( $current ) ? $current : array();
		$merged  = $current;

		// A Status keeps each option in the group Notion has it in now.
		$is_status     = 'status' === $type && OptionGroups::is_status( $field_id );
		$group_by_name = $is_status ? $this->status_groups_by_name( (array) ( $prop['status'] ?? array() ) ) : array();

		foreach ( $this->map_options( (array) ( $prop[ $type ]['options'] ?? array() ) ) as $option ) {
			if ( isset( $group_by_name[ $option['value'] ] ) ) {
				$option['group'] = $group_by_name[ $option['value'] ];
			}
			$index = array_search( $option['value'], array_column( $merged, 'value' ), true );
			if ( false === $index ) {
				$merged[] = $option;
				continue;
			}
			$merged[ $index ]['color'] = $option['color'];
			if ( isset( $option['group'] ) ) {
				$merged[ $index ]['group'] = $option['group'];
			}
		}
		if ( $is_status ) {
			$merged = OptionGroups::assign( $merged, true );
		}

		if ( $merged !== $current ) {
			Field::save(
				array(
					'id'      => $field_id,
					'options' => $merged,
				)
			);
		}
	}

	/**
	 * Creates the relation properties of every collection in an import.
	 * Each Notion relation becomes a Cortext pair: a two-way relation
	 * keeps both of its Notion names, and a one-way relation gets a reverse
	 * property on the target named after the source collection. A relation
	 * to a data source outside the import pairs with the collection an
	 * earlier import made of it, when `$linkable` has one; otherwise it isn't
	 * created, and the returned notes say so.
	 *
	 * @param array<string,array{collection_id:int,schema:array}> $sources  Imported
	 *        collections and their Notion schemas, keyed by data source id.
	 * @param array<string,int>                                   $linkable Collections
	 *        earlier imports made of data sources outside this one, keyed by
	 *        data source id.
	 * @return array<string,array[]>|WP_Error Notes keyed by data source id,
	 *         each `{ property, type, reason, target }`, or the first save
	 *         error.
	 */
	public function create_relations( array $sources, array $linkable = array() ) {
		$plan = $this->plan_relations( $sources, $linkable );
		foreach ( $plan['pairs'] as $pair ) {
			$field_id = $this->create_relation_pair(
				(int) $sources[ $pair['data_source_id'] ]['collection_id'],
				$pair['name'],
				$pair['prop'],
				$pair['in_job'] ? (int) $sources[ $pair['target'] ]['collection_id'] : $pair['collection_id'],
				$pair['reverse']
			);
			if ( $field_id instanceof WP_Error ) {
				return $field_id;
			}
		}

		return $plan['notes'];
	}

	/**
	 * Decides, without writing anything, which relations of an import
	 * become pairs and which can't come in. See `create_relations()`.
	 *
	 * @param array<string,array{collection_id:int,schema:array}> $sources  Imported
	 *        collections and their Notion schemas, keyed by data source id;
	 *        `collection_id` is 0 for one that doesn't exist yet.
	 * @param array<string,int>                                   $linkable Collections
	 *        earlier imports made of data sources outside this one.
	 * @return array{pairs:array[],notes:array<string,array[]>} Pairs to create,
	 *         each `{ data_source_id, name, prop, prop_id, target, in_job,
	 *         collection_id, reverse }` (`collection_id` is the target's when
	 *         it's outside the import), and the notes `create_relations()`
	 *         returns.
	 */
	public function plan_relations( array $sources, array $linkable = array() ): array {
		$notes = array_fill_keys( array_keys( $sources ), array() );
		$pairs = array();

		// A relation already in place, from a tick that stopped partway,
		// isn't created again; both sides carry their Notion id.
		$created = array();
		foreach ( $sources as $data_source_id => $source ) {
			foreach ( array_keys( $this->build_field_map( (int) $source['collection_id'] ) ) as $prop_id ) {
				$created[ "{$data_source_id}:{$prop_id}" ] = true;
			}
		}

		foreach ( $sources as $data_source_id => $source ) {
			foreach ( (array) ( $source['schema']['properties'] ?? array() ) as $name => $prop ) {
				if ( ! is_array( $prop ) || 'relation' !== ( $prop['type'] ?? '' ) ) {
					continue;
				}
				$config    = (array) ( $prop['relation'] ?? array() );
				$target_ds = (string) ( $config['data_source_id'] ?? '' );
				$prop_id   = self::decode_property_id( (string) ( $prop['id'] ?? '' ) );
				if ( isset( $created[ "{$data_source_id}:{$prop_id}" ] ) ) {
					continue;
				}
				$in_job    = isset( $sources[ $target_ds ] );
				$target_id = $in_job ? 0 : (int) ( $linkable[ $target_ds ] ?? 0 );
				$available = $in_job || $target_id > 0;

				$reverse = null;
				if ( $available && 'dual_property' === ( $config['type'] ?? '' ) ) {
					$synced_id = self::decode_property_id( (string) ( $config['dual_property']['synced_property_id'] ?? '' ) );
					if ( $in_job ) {
						$reverse = $this->find_property( $sources[ $target_ds ]['schema'], $synced_id );
					} elseif ( isset( $this->build_field_map( $target_id )[ $synced_id ] ) ) {
						// Paired already, with another copy of this collection.
						$available = false;
					} else {
						// The target's schema isn't in the import, so its
						// side allows several links.
						$reverse = array(
							'id'   => $synced_id,
							'name' => (string) ( $config['dual_property']['synced_property_name'] ?? '' ),
							'prop' => array(),
						);
					}
				}

				if ( ! $available ) {
					$notes[ $data_source_id ][] = array(
						'property' => (string) $name,
						'type'     => 'relation',
						'reason'   => 'relation_target_not_imported',
						'target'   => $target_ds,
					);
					continue;
				}

				$pairs[] = array(
					'data_source_id' => (string) $data_source_id,
					'name'           => (string) $name,
					'prop'           => $prop,
					'prop_id'        => $prop_id,
					'target'         => $target_ds,
					'in_job'         => $in_job,
					'collection_id'  => $target_id,
					'reverse'        => $reverse,
				);

				$created[ "{$data_source_id}:{$prop_id}" ] = true;
				if ( null !== $reverse ) {
					$created[ "{$target_ds}:{$reverse['id']}" ] = true;
				}
			}
		}

		return array(
			'pairs' => $pairs,
			'notes' => $notes,
		);
	}

	/**
	 * Creates one relation pair through the fields endpoint, which links the
	 * two properties, and marks each side with the Notion property it came
	 * from.
	 *
	 * @param int        $collection_id        Source collection.
	 * @param string     $name                 Source property name.
	 * @param array      $prop                 Source Notion property.
	 * @param int        $target_collection_id Target collection.
	 * @param array|null $reverse              The other side of a two-way
	 *                                         relation (`id`, `name`,
	 *                                         `prop`), or null.
	 * @return int|WP_Error Source field id, or the save error.
	 */
	private function create_relation_pair( int $collection_id, string $name, array $prop, int $target_collection_id, ?array $reverse ) {
		$field_id = $this->create_through_endpoint(
			$collection_id,
			$prop,
			array(
				'title'                 => self::property_title( $name ),
				'type'                  => 'relation',
				'related_collection_id' => $target_collection_id,
				'relation_multiple'     => ! self::relation_is_single( $prop ),
				'reverse_title'         => null === $reverse ? '' : self::property_title( $reverse['name'] ),
				'reverse_multiple'      => null === $reverse || ! self::relation_is_single( $reverse['prop'] ),
			)
		);
		if ( $field_id instanceof WP_Error ) {
			return $field_id;
		}

		if ( null !== $reverse ) {
			$reverse_id = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
			// Notion ids can hold a backslash, which saving meta strips.
			update_post_meta( $reverse_id, self::META_FIELD_PROPERTY_ID, wp_slash( $reverse['id'] ) );
			update_post_meta( $reverse_id, self::META_FIELD_NOTION_TYPE, 'relation' );
		}

		return $field_id;
	}

	/**
	 * Creates a field through the fields endpoint, which does the linking,
	 * validation and caching the field type needs, and marks it with the
	 * Notion property it came from.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $prop          Notion property.
	 * @param array $params        Endpoint body.
	 * @return int|WP_Error Field id, or the endpoint's error.
	 */
	private function create_through_endpoint( int $collection_id, array $prop, array $params ) {
		$request = new \WP_REST_Request( 'POST', "/cortext/v1/collections/{$collection_id}/fields" );
		$request->set_body_params( $params );
		$response = rest_do_request( $request );
		if ( $response->is_error() ) {
			return $response->as_error();
		}

		$field_id = (int) ( $response->get_data()['id'] ?? 0 );
		// Notion ids can hold a backslash, which saving meta strips.
		update_post_meta( $field_id, self::META_FIELD_PROPERTY_ID, wp_slash( $this->decode_property_id( (string) ( $prop['id'] ?? '' ) ) ) );
		update_post_meta( $field_id, self::META_FIELD_NOTION_TYPE, (string) ( $prop['type'] ?? '' ) );

		return $field_id;
	}

	/**
	 * Creates the formula properties of every collection in an import. A
	 * formula whose expression Cortext can run comes in as a formula;
	 * otherwise it comes in as a property of the type it returns, holding
	 * the values Notion calculated, and the returned notes say so.
	 *
	 * A formula can read another one, so it may only compile once that one
	 * exists: each round creates what it can, and when a round adds
	 * nothing, the formulas that failed for another reason than a missing
	 * property become values, which lets the rest try again.
	 *
	 * @param array<string,array{collection_id:int,schema:array}> $sources Imported
	 *        collections and their Notion schemas, keyed by data source id.
	 * @param array<string,array>                                 $samples Some rows
	 *        of each data source with formulas, to read the type each formula
	 *        returns.
	 * @return array<string,array[]>|WP_Error Notes keyed by data source id,
	 *         each `{ property, type, reason }`, or the first save error.
	 */
	public function create_formulas( array $sources, array $samples ) {
		$notes = array_fill_keys( array_keys( $sources ), array() );

		foreach ( $sources as $data_source_id => $source ) {
			$collection_id = (int) $source['collection_id'];
			$settled       = self::settle_formulas(
				self::pending_formulas( $source['schema'], $this->build_field_map( $collection_id ) ),
				fn( string $name, array $formula ) => $this->create_through_endpoint(
					$collection_id,
					$formula['prop'],
					array(
						'title'      => self::property_title( $name ),
						'type'       => 'formula',
						'expression' => $formula['expression'],
					)
				),
				function ( array $giving_up ) use ( $collection_id, $samples, $data_source_id, &$notes ) {
					$static_ids = array();
					foreach ( $giving_up as $name => $formula ) {
						$field_id = $this->create_field( $collection_id, (string) $name, $formula['prop'], self::values_type( $formula['prop'], $samples[ $data_source_id ] ?? array() ) );
						if ( $field_id instanceof WP_Error ) {
							return $field_id;
						}
						$static_ids[]               = $field_id;
						$notes[ $data_source_id ][] = self::static_formula_note( (string) $name, $formula );
					}
					$saved = ( new Documents() )->save(
						array(
							'id'     => $collection_id,
							'fields' => array_merge( Document::collection_field_ids( $collection_id ), $static_ids ),
						)
					);
					return $saved instanceof WP_Error ? $saved : null;
				}
			);
			if ( $settled instanceof WP_Error ) {
				return $settled;
			}
		}

		return $notes;
	}

	/**
	 * The formulas of a Notion schema still to create, each with its
	 * expression translated for Cortext (null when it can't be). A formula
	 * already in place, from a tick that stopped partway, isn't created
	 * again.
	 *
	 * @param array $schema   Notion data source.
	 * @param array $existing The collection's field map.
	 * @return array<string,array{prop:array,expression:?string,waiting:bool}> Keyed by property name.
	 */
	public static function pending_formulas( array $schema, array $existing ): array {
		$translator = new FormulaTranslator( $schema );
		$pending    = array();
		foreach ( (array) ( $schema['properties'] ?? array() ) as $name => $prop ) {
			if ( is_array( $prop ) && 'formula' === ( $prop['type'] ?? '' ) && ! isset( $existing[ self::decode_property_id( (string) ( $prop['id'] ?? '' ) ) ] ) ) {
				$pending[ (string) $name ] = array(
					'prop'       => $prop,
					'expression' => $translator->translate( (string) ( $prop['formula']['expression'] ?? '' ) ),
					'waiting'    => false,
				);
			}
		}
		return $pending;
	}

	/**
	 * Works through a collection's formulas in rounds. A formula can read
	 * another one, so it may only compile once that one exists: each round
	 * compiles what it can, and when a round adds nothing, the formulas that
	 * failed for another reason than a missing property are given up on,
	 * becoming values, which lets the rest try again.
	 *
	 * @param array    $pending  From `pending_formulas()`.
	 * @param callable $compile  `( name, formula )`: compiles one formula,
	 *                           returning anything but a WP_Error when it did.
	 * @param callable $give_up  `( formulas by name )`: makes these values,
	 *                           returning a WP_Error to stop.
	 * @return WP_Error|null The error `$give_up` stopped with.
	 */
	public static function settle_formulas( array $pending, callable $compile, callable $give_up ): ?WP_Error {
		while ( array() !== $pending ) {
			foreach ( $pending as $name => $formula ) {
				if ( null === $formula['expression'] ) {
					continue;
				}
				$compiled = $compile( (string) $name, $formula );
				if ( $compiled instanceof WP_Error ) {
					$pending[ $name ]['waiting'] = 'cortext_formula_unknown_prop' === $compiled->get_error_code();
					$pending[ $name ]['error']   = $compiled->get_error_message();
					continue;
				}
				unset( $pending[ $name ] );
				continue 2;
			}

			// Nothing compiled this round. Formulas still waiting for a
			// property get another try once the others are values; when
			// every one left is waiting, none of them will compile.
			$giving_up = array_filter( $pending, static fn( array $formula ): bool => ! $formula['waiting'] );
			if ( array() === $giving_up ) {
				$giving_up = $pending;
			}
			$stopped = $give_up( $giving_up );
			if ( $stopped instanceof WP_Error ) {
				return $stopped;
			}
			$pending = array_diff_key( $pending, $giving_up );
		}
		return null;
	}

	/**
	 * Note for a formula that came in as the values Notion calculated,
	 * with what kept Cortext from running it as the detail.
	 *
	 * @param string $name    Property name.
	 * @param array  $formula From `pending_formulas()`, with the compiler's
	 *                        `error` when it tried.
	 * @return array{property:string,type:string,reason:string,detail?:string}
	 */
	public static function static_formula_note( string $name, array $formula ): array {
		// An export gives a formula's or a rollup's values without how it
		// calculates them, so there's nothing to say about the formula.
		if ( ! empty( $formula['prop']['formula']['values_only'] ) ) {
			return array(
				'property' => $name,
				'type'     => 'formula',
				'reason'   => 'values_only',
			);
		}

		return array(
			'property' => $name,
			'type'     => 'formula',
			'reason'   => 'formula_static',
			'detail'   => null === $formula['expression']
				? __( 'It reads a property Cortext formulas can’t read.', 'cortext' )
				: (string) ( $formula['error'] ?? '' ),
		);
	}

	/**
	 * Cortext type for the values a Notion formula or rollup returns, read
	 * from rows since Notion's schema doesn't say. A date becomes a date and
	 * time when any row has a time. Text when no row has a value to read,
	 * or for a list of values.
	 *
	 * @param array   $prop    Notion formula or rollup property.
	 * @param array[] $samples Rows of its data source.
	 */
	public static function values_type( array $prop, array $samples ): string {
		$type     = '';
		$has_time = false;
		$key      = (string) ( $prop['type'] ?? '' );
		foreach ( $samples as $sample ) {
			foreach ( (array) ( $sample['properties'] ?? array() ) as $row_prop ) {
				if ( ! is_array( $row_prop ) || ( $row_prop['id'] ?? null ) !== ( $prop['id'] ?? '' ) ) {
					continue;
				}
				$value    = (array) ( $row_prop[ $key ] ?? array() );
				$type     = (string) ( $value['type'] ?? $type );
				$has_time = $has_time || self::has_time( (array) ( $value['date'] ?? array() ) );
			}
		}

		switch ( $type ) {
			case 'number':
				return 'number';
			case 'boolean':
				return 'checkbox';
			case 'date':
				return $has_time ? 'datetime' : 'date';
			default:
				return 'text';
		}
	}

	/**
	 * Makes a collection's date properties a date and time when a row has a
	 * time in them. Notion decides that date by date and its schema doesn't
	 * say, so it's only known from the rows, which can be any batch of them.
	 * Values saved before that keep their day, as Cortext reads a day in a
	 * date and time: from midnight on the site's clock.
	 *
	 * @param int     $collection_id Collection document ID.
	 * @param array[] $raw_rows      Notion rows.
	 */
	public function add_times( int $collection_id, array $raw_rows ): void {
		$timed = array();
		foreach ( $raw_rows as $row ) {
			foreach ( (array) ( $row['properties'] ?? array() ) as $prop ) {
				if ( is_array( $prop ) && 'date' === ( $prop['type'] ?? '' ) && self::has_time( (array) ( $prop['date'] ?? array() ) ) ) {
					$timed[ self::decode_property_id( (string) ( $prop['id'] ?? '' ) ) ] = true;
				}
			}
		}
		if ( array() === $timed ) {
			return;
		}

		foreach ( array_intersect_key( $this->build_field_map( $collection_id ), $timed ) as $field ) {
			$state = (string) get_post_meta( $field['id'], self::META_FIELD_TIMED, true );
			if ( 'changing' !== $state && ( 'date' !== $field['type'] || '' !== $state ) ) {
				continue;
			}
			if ( 'date' === $field['type'] ) {
				// Changing the type clears the default, but a day is still
				// a good one.
				$default = get_post_meta( $field['id'], FieldDefaults::META_KEY, true );
				$request = new \WP_REST_Request( 'POST', "/cortext/v1/fields/{$field['id']}/convert" );
				$request->set_body_params( array( 'type' => 'datetime' ) );
				update_post_meta( $field['id'], self::META_FIELD_TIMED, 'changing' );
				if ( rest_do_request( $request )->is_error() ) {
					delete_post_meta( $field['id'], self::META_FIELD_TIMED );
					continue;
				}
				$default = FieldDefaults::normalize_for_field( $field['id'], $default );
				if ( null !== $default ) {
					update_post_meta( $field['id'], FieldDefaults::META_KEY, wp_slash( (string) wp_json_encode( $default ) ) );
				}
			}

			// Registered when the request started, for a date: saving would
			// cut the time off.
			$key = "field-{$field['id']}";
			unregister_post_meta( Document::POST_TYPE, $key );
			Document::register_meta_of_field( $field['id'] );
			$this->store_days_as_moments( $collection_id, $key );
			update_post_meta( $field['id'], self::META_FIELD_TIMED, '1' );
		}
	}

	/**
	 * Whether a Notion date value has a time.
	 *
	 * @param array $date Notion date, `{ start, end }`.
	 */
	private static function has_time( array $date ): bool {
		return strlen( (string) ( $date['start'] ?? '' ) ) > 10;
	}

	/**
	 * One end of a Notion date. A time comes with its offset, or without one
	 * next to the time zone it's in.
	 *
	 * @param array  $date Notion date, `{ start, end, time_zone }`.
	 * @param string $end  `start` or `end`.
	 */
	private static function date_text( array $date, string $end ): string {
		$text = (string) $date[ $end ];
		if ( empty( $date['time_zone'] ) || strlen( $text ) <= 10 ) {
			return $text;
		}
		try {
			return ( new \DateTimeImmutable( $text, new \DateTimeZone( (string) $date['time_zone'] ) ) )->format( DATE_RFC3339 );
		} catch ( \Exception ) {
			return $text;
		}
	}

	/**
	 * Rewrites a collection's plain dates as the date and time values their
	 * property now holds, so filters and sorts find them on their day. That
	 * includes documents the import otherwise leaves alone, like locked ones:
	 * their property changed too, and they still show the same day.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $key           Field meta key.
	 */
	private function store_days_as_moments( int $collection_id, string $key ): void {
		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array_keys( get_post_stati() ),
				'tax_query'      => $this->collection_tax_query( $collection_id ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);
		update_meta_cache( 'post', $ids );
		foreach ( $ids as $id ) {
			$value = (string) get_post_meta( (int) $id, $key, true );
			if ( '' !== $value ) {
				update_post_meta( (int) $id, $key, wp_slash( DateValue::normalize( $value, 'datetime' ) ) );
			}
		}
	}

	/**
	 * Creates the rollup properties of every collection in an import, once
	 * its relations exist. A rollup comes in when Cortext can calculate
	 * it; otherwise it comes in as the values Notion calculated, and the
	 * returned notes say why: its relation or the property it reads wasn't
	 * imported, or Cortext has no matching calculation.
	 *
	 * @param array<string,array{collection_id:int,schema:array}> $sources Imported
	 *        collections and their Notion schemas, keyed by data source id.
	 * @param array<string,array>                                 $samples Some rows
	 *        of each data source with rollups, to read the type of their values.
	 * @param bool                                                $formulas_in   Whether
	 *        the formulas are in. Until they are, a rollup that reads one still
	 *        to come waits, so formulas can read the rest.
	 * @return array<string,array[]>|WP_Error Notes keyed by data source id, each
	 *         `{ property, type, reason, detail }`, or the first field that
	 *         couldn't be saved.
	 */
	public function create_rollups( array $sources, array $samples, bool $formulas_in = true ) {
		$notes  = array_fill_keys( array_keys( $sources ), array() );
		$fields = array();
		foreach ( $sources as $data_source_id => $source ) {
			$fields[ $data_source_id ] = $this->build_field_map( (int) $source['collection_id'] );
		}

		foreach ( $sources as $data_source_id => $source ) {
			foreach ( (array) ( $source['schema']['properties'] ?? array() ) as $name => $prop ) {
				if ( ! is_array( $prop ) || 'rollup' !== ( $prop['type'] ?? '' ) ) {
					continue;
				}
				$existing = $fields[ $data_source_id ][ $this->decode_property_id( (string) ( $prop['id'] ?? '' ) ) ] ?? null;
				if ( null !== $existing ) {
					// In place, from an earlier import or a tick that stopped
					// partway. One that came in as values becomes a rollup
					// once Cortext can calculate it, like when the collection
					// it reads was imported since.
					if ( 'rollup' !== $existing['type'] && ! isset( $this->rollups_as_values[ $existing['id'] ] ) ) {
						$this->create_rollup( $sources, $fields, (string) $data_source_id, (string) $name, $prop, (int) $existing['id'] );
					}
					continue;
				}
				if ( ! $formulas_in && self::reads_formula_to_come( $sources, $fields, (array) $source['schema'], $prop ) ) {
					continue;
				}
				$note = $this->create_rollup( $sources, $fields, (string) $data_source_id, (string) $name, $prop );
				if ( null === $note ) {
					continue;
				}
				$field_id = $this->create_field( (int) $source['collection_id'], (string) $name, $prop, self::values_type( $prop, $samples[ $data_source_id ] ?? array() ) );
				if ( $field_id instanceof WP_Error ) {
					return $field_id;
				}
				// Attached the way the fields endpoint attaches the rollups
				// Cortext calculates.
				add_post_meta( (int) $source['collection_id'], 'cortext_fields', (string) $field_id );
				$this->rollups_as_values[ $field_id ] = true;
				$notes[ $data_source_id ][]           = array(
					'property' => (string) $name,
					'type'     => 'rollup',
				) + $note;
			}
		}

		return $notes;
	}

	/**
	 * Creates one rollup, or explains why it can't.
	 *
	 * @param array  $sources        Imported collections and schemas.
	 * @param array  $fields         Each collection's field map, keyed by
	 *                               data source id.
	 * @param string $data_source_id The rollup's data source.
	 * @param string $name           Rollup property name.
	 * @param array  $prop           Notion rollup property.
	 * @param int    $values_id      The property it came in as before, with
	 *                               the values Notion calculated, to turn into
	 *                               the rollup.
	 * @return array|null `{ reason, detail }` when it wasn't created.
	 */
	private function create_rollup( array $sources, array $fields, string $data_source_id, string $name, array $prop, int $values_id = 0 ): ?array {
		$plan = self::rollup_plan( $fields[ $data_source_id ], $prop, $this->related_fields( $sources, $fields ) );
		if ( isset( $plan['reason'] ) ) {
			return $plan;
		}

		$params = array(
			'title'                    => self::property_title( $name ),
			'type'                     => 'rollup',
			'rollup_relation_field_id' => $plan['relation']['id'],
			'rollup_aggregator'        => $plan['aggregator'],
		);
		if ( null !== $plan['target'] ) {
			$params['rollup_target_field_id'] = $plan['target']['id'];
		}

		// The endpoint turns down calculations that don't fit the property
		// they read, like a sum of text.
		$created = $values_id > 0
			? self::make_rollup( $values_id, $params )
			: $this->create_through_endpoint( (int) $sources[ $data_source_id ]['collection_id'], $prop, $params );
		if ( $created instanceof WP_Error ) {
			return self::rollup_note( 'rollup_target_type', $prop );
		}

		return null;
	}

	/**
	 * Whether a rollup reads a formula of a collection in the import that
	 * isn't there yet.
	 *
	 * @param array $sources Imported collections and schemas.
	 * @param array $fields  Field maps of the imported collections, keyed by
	 *                       data source id.
	 * @param array $schema  Notion data source the rollup belongs to.
	 * @param array $prop    Notion rollup property.
	 */
	public static function reads_formula_to_come( array $sources, array $fields, array $schema, array $prop ): bool {
		$config      = (array) ( $prop['rollup'] ?? array() );
		$relation_id = self::decode_property_id( (string) ( $config['relation_property_id'] ?? '' ) );
		$target_id   = self::decode_property_id( (string) ( $config['rollup_property_id'] ?? '' ) );
		foreach ( (array) ( $schema['properties'] ?? array() ) as $relation ) {
			if ( ! is_array( $relation ) || self::decode_property_id( (string) ( $relation['id'] ?? '' ) ) !== $relation_id ) {
				continue;
			}
			$target_ds = (string) ( $relation['relation']['data_source_id'] ?? '' );
			if ( isset( $fields[ $target_ds ][ $target_id ] ) ) {
				return false;
			}
			foreach ( (array) ( $sources[ $target_ds ]['schema']['properties'] ?? array() ) as $target ) {
				if ( is_array( $target ) && 'formula' === ( $target['type'] ?? '' ) && self::decode_property_id( (string) ( $target['id'] ?? '' ) ) === $target_id ) {
					return true;
				}
			}
		}
		return false;
	}

	/**
	 * Turns a property holding the values of a Notion rollup into the
	 * rollup, keeping its id so the views showing it still do. The values
	 * go, since Cortext calculates them from then on. The fields endpoint
	 * turns it down when a formula reads the property and can't read the
	 * rollup.
	 *
	 * @param int   $field_id Field the rollup came in as.
	 * @param array $params   Rollup settings, as the fields endpoint takes
	 *                        them.
	 * @return true|WP_Error
	 */
	private static function make_rollup( int $field_id, array $params ) {
		$type = (string) get_post_meta( $field_id, 'type', true );
		update_post_meta( $field_id, 'type', 'rollup' );
		$request = new \WP_REST_Request( 'POST', "/cortext/v1/fields/{$field_id}/rollup" );
		$request->set_body_params( $params );
		$response = rest_do_request( $request );
		if ( $response->is_error() ) {
			update_post_meta( $field_id, 'type', $type );
			return $response->as_error();
		}
		Field::delete_values( $field_id );
		// Deleting by key doesn't tell the index which rows changed, and a
		// rollup has nothing in it.
		$index = new FieldValueIndex();
		if ( $index->can_write() ) {
			$index->delete_field( $field_id );
		}
		return true;
	}

	/**
	 * Decides, without writing anything, what a Notion rollup becomes: the
	 * relation and property it reads and its Cortext calculation, or why it
	 * can't come in. Whether the calculation fits the property it reads is
	 * left to the fields endpoint, or to `FieldsController::rollup_target_error()`.
	 *
	 * @param array    $fields         Field map of the rollup's collection.
	 * @param array    $prop           Notion rollup property.
	 * @param callable $related_fields `( relation field )`: field map of the
	 *                                 collection it links to.
	 * @return array `{ relation, aggregator, target }`, with a null target
	 *               for a count, or `{ reason, detail }` when it can't come in.
	 */
	public static function rollup_plan( array $fields, array $prop, callable $related_fields ): array {
		$config      = (array) ( $prop['rollup'] ?? array() );
		$function    = (string) ( $config['function'] ?? '' );
		$relation_id = self::decode_property_id( (string) ( $config['relation_property_id'] ?? '' ) );
		$relation    = $fields[ $relation_id ] ?? null;
		if ( null === $relation || 'relation' !== $relation['type'] ) {
			return array(
				'reason' => 'rollup_relation_skipped',
				'detail' => (string) ( $config['relation_property_name'] ?? '' ),
			);
		}

		$aggregator = self::ROLLUP_AGGREGATORS[ $function ] ?? null;
		if ( null === $aggregator ) {
			return array(
				'reason' => 'rollup_unsupported',
				'detail' => $function,
			);
		}

		// Counting the related rows needs no property to read, which also
		// covers a count of their titles. Anything else reads a field, or the
		// titles.
		$target = null;
		if ( 'count' !== $aggregator ) {
			$target_id = self::decode_property_id( (string) ( $config['rollup_property_id'] ?? '' ) );
			if ( 'title' === $target_id ) {
				return array(
					'relation'   => $relation,
					'aggregator' => $aggregator,
					'target'     => array(
						'id'   => Field::ROLLUP_TITLE_TARGET,
						'type' => Field::ROLLUP_TITLE_TARGET,
					),
				);
			}
			$target = $related_fields( $relation )[ $target_id ] ?? null;
			if ( null === $target ) {
				return self::rollup_note( 'rollup_target_not_imported', $prop );
			}
		}

		return array(
			'relation'   => $relation,
			'aggregator' => $aggregator,
			'target'     => $target,
		);
	}

	/**
	 * Why a rollup didn't come in, naming the property it reads.
	 *
	 * @param string $reason Reason.
	 * @param array  $prop   Notion rollup property.
	 * @return array{reason:string,detail:string}
	 */
	public static function rollup_note( string $reason, array $prop ): array {
		return array(
			'reason' => $reason,
			'detail' => (string) ( $prop['rollup']['rollup_property_name'] ?? '' ),
		);
	}

	/**
	 * Finds the field map of the collection a relation field links to:
	 * one in the import, as `$fields` has it, or one imported before.
	 *
	 * @param array $sources Imported collections and schemas.
	 * @param array $fields  Field maps of the imported collections, keyed by
	 *                       data source id.
	 * @return callable `( relation field )`: its target's field map.
	 */
	public function related_fields( array $sources, array $fields ): callable {
		return function ( array $relation ) use ( $sources, $fields ): array {
			$target_collection = (int) get_post_meta( (int) $relation['id'], 'related_collection_id', true );
			foreach ( $sources as $id => $source ) {
				if ( (int) $source['collection_id'] === $target_collection ) {
					return $fields[ $id ] ?? array();
				}
			}
			return $this->build_field_map( $target_collection );
		};
	}

	/**
	 * Whether a Notion relation property holds at most one page.
	 *
	 * @param array $prop Notion relation property.
	 */
	public static function relation_is_single( array $prop ): bool {
		return 1 === (int) ( $prop['relation']['limit'] ?? 0 );
	}

	/**
	 * A property of a Notion schema by its decoded id, as `{ id, name,
	 * prop }`, or null.
	 *
	 * @param array  $schema  Notion data source.
	 * @param string $prop_id Decoded property id.
	 */
	private function find_property( array $schema, string $prop_id ): ?array {
		foreach ( (array) ( $schema['properties'] ?? array() ) as $name => $prop ) {
			if ( is_array( $prop ) && $this->decode_property_id( (string) ( $prop['id'] ?? '' ) ) === $prop_id ) {
				return array(
					'id'   => $prop_id,
					'name' => (string) $name,
					'prop' => $prop,
				);
			}
		}
		return null;
	}

	/**
	 * Puts a collection's properties in the order of its Notion schema,
	 * since properties that need other collections are created after the
	 * rest. Properties Notion doesn't have, like the reverse side of a
	 * one-way relation, go last.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $schema        Its Notion data source.
	 */
	public function order_fields( int $collection_id, array $schema ): void {
		$position = array();
		foreach ( array_values( (array) ( $schema['properties'] ?? array() ) ) as $index => $prop ) {
			if ( is_array( $prop ) ) {
				$position[ $this->decode_property_id( (string) ( $prop['id'] ?? '' ) ) ] = $index;
			}
		}

		$field_ids = Document::collection_field_ids( $collection_id );
		$ordered   = $field_ids;
		usort(
			$ordered,
			function ( int $a, int $b ) use ( $position ): int {
				return ( $position[ (string) get_post_meta( $a, self::META_FIELD_PROPERTY_ID, true ) ] ?? PHP_INT_MAX )
					<=> ( $position[ (string) get_post_meta( $b, self::META_FIELD_PROPERTY_ID, true ) ] ?? PHP_INT_MAX );
			}
		);
		if ( $ordered !== $field_ids ) {
			( new Documents() )->save(
				array(
					'id'     => $collection_id,
					'fields' => $ordered,
				)
			);
		}
	}

	/**
	 * Brings a Notion database's views into its collection as named views,
	 * in Notion's order, as far as a data view can (see `ViewTranslator`).
	 *
	 * An import of a collection imported before updates each view it brought
	 * in that nobody changed in Cortext since, title included, takes out the
	 * ones Notion no longer has and adds the ones Notion added. A view changed
	 * in Cortext stays as it is, one deleted there stays deleted, and views
	 * made in Cortext are left alone. When a collection's single view from
	 * before named views was changed in Cortext, or came in before imports
	 * brought views in, it stands for Notion's first view.
	 *
	 * @param int      $collection_id Collection document ID.
	 * @param array[]  $views         Full `/views/{id}` payloads of the
	 *                                collection's data source, in Notion's
	 *                                order.
	 * @param string[] $listed_ids    Every view Notion listed for the
	 *                                database, read or not, so a view that
	 *                                couldn't be read isn't taken for one
	 *                                Notion deleted.
	 * @param array    $schema        The collection's Notion data source.
	 * @return array[] What didn't come across, as import notes.
	 */
	public function apply_views( int $collection_id, array $views, array $listed_ids, array $schema ): array {
		$sources = get_post_meta( $collection_id, self::META_COLLECTION_VIEWS, true );
		$sources = is_string( $sources ) ? json_decode( $sources, true ) : null;
		$config  = ViewConfig::for_collection( $collection_id );
		$entries = $config['view_list'];
		$first   = ! is_array( $sources );
		if ( $first ) {
			$sources = array();
			if ( ! $this->holds_only_imported_view( $collection_id ) ) {
				if ( array() !== $views ) {
					$sources[] = array(
						'id'   => (string) ( $views[0]['id'] ?? '' ),
						'slug' => $entries[0]['slug'],
						'hash' => '',
					);
				}
			} else {
				// The view the collection was made with, or the one an import
				// wrote before named views, gives way to Notion's.
				$entries = array();
			}
		}

		$by_id = array_column( $sources, null, 'id' );
		// A view deleted in Cortext keeps its slug, so a new one doesn't take
		// it and get mistaken for it.
		$slugs = array_merge( array_column( $entries, 'slug' ), array_column( $sources, 'slug' ) );
		$next  = array();
		$notes = array();
		foreach ( $views as $view ) {
			$id     = (string) ( $view['id'] ?? '' );
			$title  = (string) ( $view['name'] ?? '' );
			$source = $by_id[ $id ] ?? null;
			unset( $by_id[ $id ] );
			$index = null === $source ? false : array_search( $source['slug'], array_column( $entries, 'slug' ), true );
			if ( null !== $source && ( false === $index || self::view_entry_hash( $entries[ $index ] ) !== $source['hash'] ) ) {
				// Deleted or changed in Cortext.
				$next[] = $source;
				continue;
			}

			$translated = $this->translate_view( $collection_id, $view, $schema );
			$notes      = array_merge( $notes, $translated['notes'] );
			if ( false !== $index ) {
				$entries[ $index ]['title'] = $title;
				$entries[ $index ]['view']  = self::with_view_settings( $entries[ $index ]['view'], $translated['view'] );
				// Hashed again once saved.
				unset( $source['hash'] );
				$next[] = $source;
				continue;
			}
			$slug      = self::view_slug( $title, $slugs );
			$slugs[]   = $slug;
			$entries[] = array(
				'slug'  => $slug,
				'title' => $title,
				'view'  => self::with_view_settings( DataView::default_view(), $translated['view'] ),
			);
			$next[]    = array(
				'id'   => $id,
				'slug' => $slug,
			);
		}

		// Views Notion no longer has go too, unless they changed in Cortext.
		foreach ( $by_id as $id => $source ) {
			if ( in_array( (string) $id, $listed_ids, true ) ) {
				// Listed but not read this time.
				$next[] = $source;
				continue;
			}
			$index = array_search( $source['slug'], array_column( $entries, 'slug' ), true );
			if ( false !== $index && count( $entries ) > 1 && self::view_entry_hash( $entries[ $index ] ) === $source['hash'] ) {
				array_splice( $entries, $index, 1 );
			}
		}
		// With nothing read, a collection with no record yet keeps going
		// without one, so its view can still stand for Notion's first.
		if ( array() === $entries || ( $first && array() === $next ) ) {
			return $notes;
		}

		$normalized = ViewConfig::normalize( array( 'view_list' => $entries ) + $config, false );
		if ( $normalized !== $config ) {
			$saved = ViewConfig::save( $collection_id, $normalized );
			if ( $saved instanceof WP_Error ) {
				return array();
			}
		}

		// Each view's hash is taken as saved, so a later import can tell
		// whether it changed in Cortext since.
		$saved_entries = array_column( $normalized['view_list'], null, 'slug' );
		foreach ( $next as $i => $source ) {
			if ( ! isset( $source['hash'] ) ) {
				$next[ $i ]['hash'] = isset( $saved_entries[ $source['slug'] ] ) ? self::view_entry_hash( $saved_entries[ $source['slug'] ] ) : '';
			}
		}
		update_post_meta( $collection_id, self::META_COLLECTION_VIEWS, wp_slash( (string) wp_json_encode( $next ) ) );

		return $notes;
	}

	/**
	 * Whether a collection with no record of the Notion views it holds still
	 * shows only the view it was made with, or the single view an import
	 * wrote before named views, unchanged.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private function holds_only_imported_view( int $collection_id ): bool {
		if ( null !== ViewConfig::saved( $collection_id ) ) {
			return false;
		}
		$current = ViewConfig::owner_block_view( $collection_id ) ?? DataView::default_view();
		return get_post_meta( $collection_id, self::META_COLLECTION_VIEW_HASH, true ) === self::view_hash( $current );
	}

	/**
	 * Slug of a view brought in from Notion: its name, made unique.
	 *
	 * @param string   $title Notion view name.
	 * @param string[] $taken Slugs the collection's views have.
	 */
	private static function view_slug( string $title, array $taken ): string {
		// Characters slugs don't keep, like emoji, come out of
		// `sanitize_title()` as escapes; the rest of the name stays.
		$base = sanitize_key( trim( (string) preg_replace( '/(%[0-9a-f]{2})+/i', '-', sanitize_title( $title ) ), '-' ) );
		$base = (string) preg_replace( '/-+/', '-', $base );
		$base = '' === $base ? 'view' : $base;
		$slug = $base;
		$i    = 1;
		while ( in_array( $slug, $taken, true ) ) {
			$slug = $base . '-' . ( ++$i );
		}
		return $slug;
	}

	/**
	 * Hash of a named view's title and the settings an import sets.
	 *
	 * @param array $entry `{ slug, title, view }`.
	 */
	private static function view_entry_hash( array $entry ): string {
		return md5( $entry['title'] . '|' . self::view_hash( $entry['view'] ) );
	}

	/**
	 * The view a collection view block on a page shows for a Notion view of
	 * its collection: the block's default view with the settings the Notion
	 * view translated to.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $view          Full `/views/{id}` payload.
	 * @param array $properties    Properties of the data source the view
	 *                             shows, as Notion lists them.
	 * @return array{view:array,notes:array[]} The block's view, and what
	 *                                         didn't come across, as
	 *                                         import notes.
	 */
	public function block_view( int $collection_id, array $view, array $properties ): array {
		$translated = $this->translate_view( $collection_id, $view, array( 'properties' => $properties ) );
		return array(
			'view'  => self::view_for_json( self::with_view_settings( DataView::default_view(), $translated['view'] ) ),
			'notes' => $translated['notes'],
		);
	}

	/**
	 * `ViewTranslator::translate()` for a collection's fields.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $view          Full `/views/{id}` payload.
	 * @param array $schema        The Notion data source the view shows.
	 * @return array{view:array,notes:array[]}
	 */
	private function translate_view( int $collection_id, array $view, array $schema ): array {
		return ViewTranslator::translate( $view, $schema, $this->build_field_map( $collection_id ), Document::collection_field_ids( $collection_id ) );
	}

	/**
	 * A data view with the settings a Notion view translated to. Its other
	 * settings, like the page size, stay.
	 *
	 * @param array $view     Data view.
	 * @param array $settings `ViewTranslator::translate()['view']`.
	 */
	private static function with_view_settings( array $view, array $settings ): array {
		$type = $settings['type'];
		foreach ( self::IMPORTED_VIEW_KEYS as $key ) {
			if ( 'fieldsByType' === $key ) {
				$view[ $key ] = array_merge( (array) ( $view[ $key ] ?? array() ), $settings[ $key ] ?? array() );
			} elseif ( null === ( $settings[ $key ] ?? null ) && in_array( $key, array( 'groupBy', 'mediaField' ), true ) ) {
				unset( $view[ $key ] );
			} else {
				$view[ $key ] = $settings[ $key ];
			}
		}

		// The data view keeps each layout's settings apart and shows the
		// active one's as `layout`; see tech-debt.md#td-dataviews-view-state-shape.
		$buckets = (array) ( $view['layoutByType'] ?? array() );
		$layout  = (array) ( $buckets[ $type ] ?? array() );
		unset( $layout['styles'] );
		if ( array() !== $settings['styles'] ) {
			$layout['styles'] = $settings['styles'];
		}
		if ( isset( $settings['board'] ) ) {
			unset( $layout['groupField'], $layout['statusColumns'] );
			$layout = array_merge( $layout, $settings['board'] );
		}
		if ( isset( $settings['calendar'] ) ) {
			unset( $layout['dateField'], $layout['scale'] );
			$layout = array_merge( $layout, $settings['calendar'] );
		}
		$buckets[ $type ]     = $layout;
		$view['layoutByType'] = $buckets;
		$view['layout']       = $layout;
		$view['page']         = 1;

		return $view;
	}

	/**
	 * A data view with its empty settings objects as objects, which an
	 * array would turn into an empty list in the block's JSON.
	 *
	 * @param array $view Data view.
	 */
	private static function view_for_json( array $view ): array {
		foreach ( array( 'layout', 'calculations' ) as $key ) {
			if ( array() === ( $view[ $key ] ?? null ) ) {
				$view[ $key ] = new \stdClass();
			}
		}
		foreach ( (array) ( $view['layoutByType'] ?? array() ) as $type => $layout ) {
			if ( array() === $layout ) {
				$view['layoutByType'][ $type ] = new \stdClass();
			}
		}
		return $view;
	}

	/**
	 * Hash of the settings of a data view an import of a Notion view sets.
	 *
	 * @param array $view Data view.
	 */
	private static function view_hash( array $view ): string {
		$settings           = array_intersect_key( $view, array_flip( self::IMPORTED_VIEW_KEYS ) );
		$settings['styles'] = $view['layout']['styles'] ?? array();
		$type               = $view['type'] ?? '';
		if ( isset( self::IMPORTED_LAYOUT_KEYS[ $type ] ) ) {
			$settings[ $type ] = array_intersect_key( (array) ( $view['layoutByType'][ $type ] ?? array() ), array_flip( self::IMPORTED_LAYOUT_KEYS[ $type ] ) );
		}
		return md5( (string) wp_json_encode( self::sorted_keys( $settings ) ) );
	}

	/**
	 * A value with its keys sorted at every level, so the same settings
	 * hash the same whatever order they were saved in.
	 *
	 * @param mixed $value Value.
	 * @return mixed
	 */
	private static function sorted_keys( $value ) {
		if ( ! is_array( $value ) ) {
			return $value;
		}
		$value = array_map( array( self::class, 'sorted_keys' ), $value );
		ksort( $value );
		return $value;
	}

	/**
	 * Deletes fields created for an update that failed.
	 *
	 * @param int[] $field_ids Field documents to delete.
	 */
	private function discard_fields( array $field_ids ): void {
		foreach ( $field_ids as $field_id ) {
			wp_delete_post( (int) $field_id, true );
		}
	}

	/**
	 * Removes an imported collection that has no rows yet, along with its
	 * fields. Used when a later collection of the same import fails to
	 * save.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public function discard_collection( int $collection_id ): void {
		$this->discard_partial_collection( $collection_id, Document::collection_field_ids( $collection_id ) );
	}

	/**
	 * Removes a half-built collection and the fields created for it, so a
	 * failed import leaves nothing behind. Field creation can fail midway, and
	 * designation can fail after every field exists; both paths unwind here.
	 *
	 * @param int   $collection_id Collection document to delete.
	 * @param int[] $field_ids     Field documents created before the failure.
	 */
	private function discard_partial_collection( int $collection_id, array $field_ids ): void {
		$this->discard_fields( $field_ids );
		wp_delete_post( $collection_id, true );
	}

	/**
	 * Creates the document a standalone Notion page becomes, in the page
	 * tree under `$parent_id`. Its icon, cover and content come later.
	 *
	 * @param string $title        Page title.
	 * @param string $notion_id    Notion page id.
	 * @param int    $parent_id    Parent document, 0 for the top of the tree.
	 * @param string $created_time Notion's `created_time`.
	 * @param string $edited_time  Notion's `last_edited_time`.
	 * @return int|WP_Error Document ID or error.
	 */
	public function create_page( string $title, string $notion_id, int $parent_id, string $created_time, string $edited_time ) {
		return ( new Documents() )->save(
			array(
				// Saving unslashes the title.
				'title'    => wp_slash( trim( $title ) ),
				'status'   => 'private',
				'parent'   => $parent_id,
				'date_gmt' => self::gmt( $created_time ),
				'meta'     => array(
					self::META_ROW_PAGE_ID     => $notion_id,
					self::META_ROW_EDITED_TIME => $edited_time,
				),
			)
		);
	}

	/**
	 * The page tree document an earlier import made of a Notion page, or 0.
	 * See `pick_copy` for which one when there are several.
	 *
	 * @param string $notion_id Notion page id.
	 * @param int    $root_id   Page the import started from, or the row it sits in, or 0.
	 */
	public function find_page( string $notion_id, int $root_id = 0 ): int {
		return $this->pick_copy(
			get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => array_keys( get_post_stati() ),
					'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
						array(
							'key'   => self::META_ROW_PAGE_ID,
							'value' => $notion_id,
						),
						DocumentPlacement::in_tree_meta_clause(),
					),
					'fields'         => 'ids',
					'orderby'        => 'ID',
					'order'          => 'DESC',
					'posts_per_page' => -1,
					'no_found_rows'  => true,
				)
			),
			$root_id
		);
	}

	/**
	 * Gives an imported page the title its Notion page has now and moves it
	 * under `$parent_id`, where Notion has it.
	 *
	 * @param int    $document_id Page document ID.
	 * @param string $title       Title in Notion.
	 * @param int    $parent_id   Parent document.
	 * @param string $edited_time Notion's `last_edited_time`.
	 * @return bool Whether anything changed.
	 */
	public function update_page( int $document_id, string $title, int $parent_id, string $edited_time ): bool {
		// Stored first, so the saves below make it the page's Last edited.
		update_post_meta( $document_id, self::META_ROW_EDITED_TIME, $edited_time );
		$title = trim( $title );
		if ( get_post_field( 'post_title', $document_id ) === $title ) {
			return $this->move_under( $document_id, $parent_id );
		}
		$payload = array(
			'id'    => $document_id,
			// Saving unslashes the title.
			'title' => wp_slash( $title ),
		);
		if ( (int) get_post_field( 'post_parent', $document_id ) !== $parent_id ) {
			$payload['parent'] = $parent_id;
		}
		return ! ( ( new Documents() )->save( $payload ) instanceof WP_Error );
	}

	/**
	 * Moves an imported page or collection under `$parent_id` when it's
	 * somewhere else.
	 *
	 * @param int $document_id Document ID.
	 * @param int $parent_id   Parent document.
	 * @return bool Whether it moved.
	 */
	public function move_under( int $document_id, int $parent_id ): bool {
		if ( (int) get_post_field( 'post_parent', $document_id ) === $parent_id ) {
			return false;
		}
		return ! ( ( new Documents() )->save(
			array(
				'id'     => $document_id,
				'parent' => $parent_id,
			)
		) instanceof WP_Error );
	}

	/**
	 * Gives the rows and pages an import writes the time they were last
	 * edited in Notion as their Last edited, instead of the time of the
	 * write, until `stop_following_notion_edit_times`. Only while an import
	 * runs, so editing them in Cortext afterwards works as usual.
	 */
	public static function follow_notion_edit_times(): void {
		add_filter( 'wp_insert_post_data', array( self::class, 'notion_edit_time' ), 20, 2 );
	}

	/**
	 * Stops `follow_notion_edit_times`.
	 */
	public static function stop_following_notion_edit_times(): void {
		remove_filter( 'wp_insert_post_data', array( self::class, 'notion_edit_time' ), 20 );
	}

	/**
	 * Sets a document's modified date to the Notion edit time it's saved
	 * with, or has from an earlier save. Not when it goes to Trash, which
	 * lists documents by when they were last modified. A revision of a
	 * document, which WordPress dates with the document's modified date,
	 * is dated now instead, so revisions stay in the order they were made
	 * and saves close together still make one.
	 *
	 * @param array $data    Slashed post data about to be written.
	 * @param array $postarr Sanitized post data passed to `wp_insert_post`.
	 * @return array
	 */
	public static function notion_edit_time( array $data, array $postarr ): array {
		if ( 'revision' === ( $data['post_type'] ?? '' ) && Document::POST_TYPE === get_post_type( (int) ( $data['post_parent'] ?? 0 ) ) ) {
			$data['post_date_gmt']     = current_time( 'mysql', true );
			$data['post_date']         = current_time( 'mysql' );
			$data['post_modified_gmt'] = $data['post_date_gmt'];
			$data['post_modified']     = $data['post_date'];
			return $data;
		}
		if ( Document::POST_TYPE !== ( $data['post_type'] ?? '' ) || Documents::STATUS_TRASH === ( $data['post_status'] ?? '' ) ) {
			return $data;
		}
		$edited = (string) ( $postarr['meta_input'][ self::META_ROW_EDITED_TIME ]
			?? ( empty( $postarr['ID'] ) ? '' : get_post_meta( (int) $postarr['ID'], self::META_ROW_EDITED_TIME, true ) ) );
		$gmt    = self::gmt( $edited );
		if ( '' !== $gmt ) {
			$data['post_modified_gmt'] = $gmt;
			$data['post_modified']     = get_date_from_gmt( $gmt );
		}
		return $data;
	}

	/**
	 * The UTC `Y-m-d H:i:s` form of a Notion timestamp, or an empty string
	 * when there's none.
	 *
	 * @param string $time Notion timestamp, such as `2024-05-01T09:30:00.000Z`.
	 */
	private static function gmt( string $time ): string {
		return (string) DateTimeValue::moment( $time )?->format( 'Y-m-d H:i:s' );
	}

	/**
	 * Marks a document in a page tree as seen by import run `$run_id`, and
	 * as brought in by the import of `$root_id`, unless it belongs to a page
	 * imported on its own that this run went through too.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $run_id      Id of the run.
	 * @param int    $root_id     Page the import started from, or the row it sits in.
	 */
	public function stamp( int $document_id, string $run_id, int $root_id ): void {
		if ( ! $this->belongs_to_run( $document_id, $root_id, $run_id ) ) {
			update_post_meta( $document_id, self::META_SYNC_OWNER, (string) $root_id );
		}
		update_post_meta( $document_id, self::META_ROW_SYNC_RUN, $run_id );
	}

	/**
	 * Whether run `$run_id` of the import of `$root_id` answers for a
	 * document in its tree: the import brought it in, or the page that did
	 * was itself seen by the run, so the run went through all of that page.
	 *
	 * @param int    $document_id Document ID.
	 * @param int    $root_id     Page the import started from, or the row it sits in.
	 * @param string $run_id      Id of the run.
	 */
	private function belongs_to_run( int $document_id, int $root_id, string $run_id ): bool {
		$owner = (int) get_post_meta( $document_id, self::META_SYNC_OWNER, true );
		return $owner > 0 && ( $owner === $root_id || get_post_meta( $owner, self::META_ROW_SYNC_RUN, true ) === $run_id );
	}

	/**
	 * Records when a page was last edited in Notion, so its content and look
	 * are only brought in again once it changes.
	 *
	 * @param int    $document_id Page document ID.
	 * @param string $edited_time Notion's `last_edited_time`.
	 * @return bool Whether the page changed in Notion since its content was
	 *              last brought in.
	 */
	public function note_edited_time( int $document_id, string $edited_time ): bool {
		update_post_meta( $document_id, self::META_ROW_EDITED_TIME, $edited_time );
		return '' === $edited_time || get_post_meta( $document_id, self::META_ROW_CONTENT_TIME, true ) !== $edited_time;
	}

	/**
	 * Gives a document the icon and cover of the Notion page or database it
	 * came from. Emoji icons are stored as they are, and Notion's own icons
	 * as their SVG drawing; image icons and covers are copied into the media
	 * library, since the cover shows the featured image and Notion's own
	 * file links expire.
	 *
	 * @param int        $document_id Document ID.
	 * @param array|null $icon        Notion `icon` object.
	 * @param array|null $cover       Notion `cover` object.
	 * @return array<string,array{0:string,1:string}> What couldn't be brought
	 *         in, `icon` or `cover`, each with its `Report` cause and detail.
	 */
	public function apply_identity( int $document_id, ?array $icon, ?array $cover ): array {
		$skipped   = array();
		$failed    = array( Report::CAUSE_FILE_FAILED, '' );
		$has_icon  = false;
		$has_cover = false;

		$library = new MediaLibrary();

		if ( null !== $icon ) {
			$value = self::emoji_icon( $icon );
			if ( NativeIcons::is_native( $icon ) ) {
				$svg   = NativeIcons::fetch( $icon );
				$value = null === $svg ? '' : (string) wp_json_encode( $svg );
			} elseif ( '' === $value ) {
				$image = $library->copy( $icon, $document_id );
				if ( $image instanceof WP_Error ) {
					$failed = MediaLibrary::cause_of( $image );
				} else {
					$value = (string) wp_json_encode(
						array(
							'type' => 'image',
							'id'   => $image,
						)
					);
				}
			}
			$value = DocumentIdentity::sanitize( $value );
			if ( '' === $value ) {
				$skipped['icon'] = $failed;
			} else {
				update_post_meta( $document_id, DocumentIdentity::META_KEY, wp_slash( $value ) );
				$has_icon = true;
			}
		}

		if ( null !== $cover ) {
			$image = $library->copy( $cover, $document_id );
			// Setting the cover it has already reports a failure.
			if ( is_int( $image ) && ( (int) get_post_thumbnail_id( $document_id ) === $image || set_post_thumbnail( $document_id, $image ) ) ) {
				$has_cover = true;
			} else {
				$skipped['cover'] = $image instanceof WP_Error ? MediaLibrary::cause_of( $image ) : array( Report::CAUSE_FILE_FAILED, '' );
			}
		}

		if ( $has_icon || $has_cover ) {
			$content = (string) get_post_field( 'post_content', $document_id );
			( new Documents() )->save(
				array(
					'id'      => $document_id,
					'content' => wp_slash( DocumentIdentity::with_identity_blocks( $content, $has_icon, $has_cover ) ),
				)
			);
		}

		return $skipped;
	}

	/**
	 * The stored form of a Notion emoji icon, or an empty string for any
	 * other icon.
	 *
	 * @param array $icon Notion `icon` object.
	 */
	private static function emoji_icon( array $icon ): string {
		if ( 'emoji' !== ( $icon['type'] ?? '' ) ) {
			return '';
		}
		return (string) wp_json_encode(
			array(
				'type'  => 'emoji',
				'value' => (string) ( $icon['emoji'] ?? '' ),
			),
			JSON_UNESCAPED_UNICODE
		);
	}

	/**
	 * Creates or updates a batch of Notion rows in a Cortext collection. A
	 * row imported before is found by its Notion page id and updated: its
	 * title and Notion property values follow Notion, and values Notion
	 * emptied are cleared. Rows in Trash, archived or locked are left as
	 * they are.
	 * Each row the batch writes is stamped with `$run_id` and the collection,
	 * which is how `retire_missing_rows` tells which rows Notion no longer
	 * has.
	 *
	 * @param int    $collection_id Cortext collection document ID.
	 * @param array  $raw_rows      Notion `/query` results (page objects).
	 * @param Report $report        Collects the rows that fail to save.
	 * @param string $run_id        Id of this import run.
	 * @return array{seen:int[],created:int[],updated:int[],content:int[],people_by_name:bool}
	 *         Rows that are in Cortext as Notion has them now, rows created,
	 *         rows whose title or values changed, rows whose body has to be
	 *         fetched (new ones and ones edited in Notion since), and whether
	 *         Notion left out someone's email, so people came in by name.
	 */
	public function import_rows( int $collection_id, array $raw_rows, Report $report, string $run_id ): array {
		$result = array(
			'seen'           => array(),
			'created'        => array(),
			'updated'        => array(),
			'content'        => array(),
			'people_by_name' => false,
		);
		if ( ! Document::is_collection( $collection_id ) ) {
			return $result;
		}

		$this->add_times( $collection_id, $raw_rows );

		$documents    = new Documents();
		$field_map    = $this->build_field_map( $collection_id );
		$has_formulas = in_array( 'formula', array_column( $field_map, 'type' ), true );
		// Each ID property's counter moves past the numbers this batch
		// brings before any row is saved, so the numbers it hands out (to
		// rows whose Notion number is taken, and to documents added later)
		// never meet one of them. Numbers up to the counter from before
		// may be taken already, so who has them is read once for the batch.
		$id_holders = array();
		foreach ( $field_map as $prop_id => $mapping ) {
			if ( UniqueIdField::TYPE !== $mapping['type'] ) {
				continue;
			}
			$counter = (int) get_post_meta( $mapping['id'], UniqueIdField::LAST_META, true );
			$numbers = array();
			foreach ( $raw_rows as $row ) {
				foreach ( (array) ( $row['properties'] ?? array() ) as $prop ) {
					if ( is_array( $prop ) && (string) $prop_id === $this->decode_property_id( (string) ( $prop['id'] ?? '' ) ) ) {
						$numbers[] = (int) ( $prop['unique_id']['number'] ?? 0 );
					}
				}
			}
			if ( array() !== $numbers && max( $numbers ) > $counter ) {
				update_post_meta( $mapping['id'], UniqueIdField::LAST_META, (string) max( $numbers ) );
			}
			$id_holders[ $mapping['id'] ] = $this->id_holders(
				(int) $mapping['id'],
				array_filter( $numbers, static fn( int $number ): bool => $number > 0 && $number <= $counter )
			);
		}
		$rows      = array_filter( $raw_rows, 'is_array' );
		$page_ids  = array_map( static fn( array $row ): string => (string) ( $row['id'] ?? '' ), $rows );
		$existing  = $this->rows_by_page_id( $collection_id, $page_ids );
		$returning = $this->rows_that_left( $collection_id, array_diff( $page_ids, array_keys( $existing ) ) );
		$existing += $returning;
		$this->adopt_made_up_rows( $collection_id, $rows, $existing, $returning );

		$this->rows_needing_identity = array();
		$this->pending_links         = array();
		$this->pending_files         = array();
		$missing_email               = false;

		foreach ( $rows as $row ) {
			// Saving trims the title, so compare and write it trimmed.
			$title       = trim( $this->page_title( $row ) );
			$page_id     = (string) ( $row['id'] ?? '' );
			$edited_time = (string) ( $row['last_edited_time'] ?? '' );
			$row_id      = $existing[ $page_id ] ?? 0;
			$is_new      = 0 === $row_id;

			if ( $row_id > 0 && ( ! Documents::is_live_status( (string) get_post_status( $row_id ) ) || DocumentFreeze::is_frozen( $row_id ) ) ) {
				continue;
			}
			// Notion has a row again that left the collection: it joins back.
			$rejoined = isset( $returning[ $page_id ] )
				&& is_array( $documents->change_memberships( $row_id, array_merge( $documents->membership_ids( $row_id ), array( $collection_id ) ) ) );

			// Single-valued cell meta rides along on the row save through
			// `meta`; multiselect needs one meta row per value, so collect
			// those and write them after the document exists.
			$single_meta  = array();
			$empty_keys   = array();
			$multi_values = array();
			$links        = array();
			$files        = array();
			foreach ( ( $row['properties'] ?? array() ) as $prop ) {
				if ( ! is_array( $prop ) ) {
					continue;
				}
				$prop_id = $this->decode_property_id( (string) ( $prop['id'] ?? '' ) );
				if ( '' === $prop_id || ! isset( $field_map[ $prop_id ] ) ) {
					continue;
				}
				$mapping = $field_map[ $prop_id ];
				$this->report_value_losses( $report, $collection_id, (int) $mapping['id'], $prop );
				if ( 'relation' === $mapping['type'] ) {
					$page_ids = array_values( array_filter( array_map( 'strval', array_column( (array) ( $prop['relation'] ?? array() ), 'id' ) ) ) );
					$more     = empty( $prop['has_more'] ) ? null : (string) $prop['id'];
					// A row imported before writes its links even when Notion
					// has none left, so the ones Notion dropped go too.
					if ( ( $mapping['writes'] || self::other_side_outside_run( $mapping['id'], $run_id ) ) && ( array() !== $page_ids || null !== $more || $row_id > 0 ) ) {
						$links[] = array(
							'field_id' => $mapping['id'],
							'page_ids' => $page_ids,
							'more'     => $more,
						);
					}
					continue;
				}
				if ( 'formula' === $mapping['type'] || 'rollup' === $mapping['type'] ) {
					// Cortext calculates these itself.
					continue;
				}
				if ( 'files' === $mapping['type'] ) {
					$files[] = array(
						'field_id' => $mapping['id'],
						'prop_id'  => (string) $prop['id'],
						'ids'      => $this->copied_files( self::property_files( $prop ) ),
					);
					continue;
				}
				if ( 'person' === $mapping['type'] ) {
					// Users are matched for the row, or for the collection
					// while the row doesn't exist yet.
					$people     = $this->notion_people( $prop, $row_id > 0 ? (int) $row_id : $collection_id, $missing_email );
					$guests_key = PersonGuests::key( (int) $mapping['id'] );
					$guests     = PersonGuests::normalize( $people['guests'] );

					$multi_values[ "field-{$mapping['id']}" ] = array_map( 'strval', $people['users'] );
					if ( '' === $guests ) {
						$empty_keys[] = $guests_key;
					} else {
						$single_meta[ $guests_key ] = $guests;
					}
					continue;
				}
				$value = $this->cell_value( $prop, $mapping['type'] );
				$key   = "field-{$mapping['id']}";

				if ( UniqueIdField::TYPE === $mapping['type'] && null !== $value ) {
					if ( array() !== array_diff( $id_holders[ $mapping['id'] ][ (int) $value ] ?? array(), array( (int) $row_id ) ) ) {
						// Another document has this number, so the row
						// keeps the one it has, or gets the next one.
						continue;
					}
				}

				// The field's type can change in Cortext after the first
				// import, so a list can meet a single-value field and the
				// other way round. Values are compared as saving stores them.
				if ( 'multiselect' === $mapping['type'] ) {
					$items = array();
					foreach ( is_array( $value ) ? $value : array( $value ) as $item ) {
						$item = (string) sanitize_meta( $key, $item, 'post', Document::POST_TYPE );
						if ( '' !== $item ) {
							$items[] = $item;
						}
					}
					$multi_values[ $key ] = $items;
					continue;
				}
				if ( is_array( $value ) ) {
					$value = 'select' === $mapping['type']
						? ( $value[0] ?? null )
						: implode( ', ', array_map( 'strval', $value ) );
				}
				if ( null !== $value ) {
					$value = sanitize_meta( $key, $value, 'post', Document::POST_TYPE );
				}
				if ( PlaceValue::TYPE === $mapping['type'] ) {
					$details = array(
						PlaceValue::coords_key( (int) $mapping['id'] ) => self::place_coords( $prop ),
						PlaceValue::address_key( (int) $mapping['id'] ) => self::place_address( $prop ),
					);
					foreach ( $details as $detail_key => $detail ) {
						if ( '' !== $detail ) {
							$single_meta[ $detail_key ] = $detail;
						} elseif ( 'place' === ( $prop['type'] ?? '' )
							|| (string) get_post_meta( (int) $row_id, $key, true ) !== (string) $value ) {
							// A property made a place in Cortext keeps the
							// coordinates and address looked up for its text
							// until the text changes in Notion.
							$empty_keys[] = $detail_key;
						}
					}
				}
				if ( null === $value || '' === $value ) {
					$empty_keys[] = $key;
					continue;
				}
				$single_meta[ $key ] = $value;
			}

			// An emoji icon comes in with the row. Anything else, such as an
			// image icon or a cover, is a download, left for the content
			// phase so a batch of rows stays quick.
			$icon  = is_array( $row['icon'] ?? null ) ? $row['icon'] : null;
			$emoji = null === $icon ? '' : DocumentIdentity::sanitize( self::emoji_icon( $icon ) );
			$cover = is_array( $row['cover'] ?? null ) ? $row['cover'] : null;

			// Like the body, a row's icon and cover follow Notion when its
			// page was edited there since the last import.
			$edited_in_notion = '' === $edited_time || get_post_meta( (int) $row_id, self::META_ROW_CONTENT_TIME, true ) !== $edited_time;

			// Saving unslashes the title and values, so they go in slashed
			// and backslashes survive.
			$changed = true;
			$failed  = false;
			if ( 0 === $row_id ) {
				$payload = array(
					'title'    => wp_slash( $title ),
					'status'   => 'private',
					'trait'    => $collection_id,
					'date_gmt' => self::gmt( (string) ( $row['created_time'] ?? '' ) ),
					'meta'     => wp_slash(
						array(
							self::META_ROW_PAGE_ID     => $page_id,
							self::META_ROW_EDITED_TIME => $edited_time,
						) + $single_meta
					),
				);
				if ( '' !== $emoji ) {
					$payload['meta'][ DocumentIdentity::META_KEY ] = wp_slash( $emoji );
					$payload['content']                            = wp_slash( DocumentIdentity::with_identity_blocks( '', true, false ) );
				}
				$row_id = $documents->save( $payload );
				if ( $row_id instanceof WP_Error || $row_id < 1 ) {
					$this->report_save_failed( $report, $collection_id, $title, $row_id instanceof WP_Error ? $row_id->get_error_message() : '' );
					continue;
				}
				$result['created'][] = (int) $row_id;
				$this->write_copied_files( (int) $row_id, $files );
			} else {
				// Stored first, so whatever the import saves below makes it
				// the row's Last edited. The creation date stays.
				update_post_meta( $row_id, self::META_ROW_EDITED_TIME, $edited_time );
				$changed = $this->row_differs( $row_id, $title, $single_meta, $empty_keys, $multi_values );
				if ( $changed ) {
					// A failed save still counts as seen below, so the row
					// isn't taken for one Notion deleted.
					$saved   = $documents->save(
						array(
							'id'    => $row_id,
							'title' => wp_slash( $title ),
							'meta'  => wp_slash( $single_meta ),
						)
					);
					$changed = ! ( $saved instanceof WP_Error );
					if ( ! $changed ) {
						$this->report_save_failed( $report, $collection_id, $title, $saved->get_error_message() );
						$failed = true;
					}
				}
				if ( $changed ) {
					foreach ( $empty_keys as $key ) {
						delete_post_meta( $row_id, $key );
					}
				}
				if ( $this->write_copied_files( (int) $row_id, $files ) ) {
					$changed = true;
				}
				if ( $edited_in_notion && $this->follow_notion_identity( $row_id, $emoji, null === $icon, null === $cover ) ) {
					$changed = true;
				}
				if ( $changed || $rejoined ) {
					$result['updated'][] = $row_id;
				}
			}
			$row_id = (int) $row_id;

			if ( $changed ) {
				foreach ( $multi_values as $key => $items ) {
					// Writing the same list again would count as an edit and
					// delete the place details kept for its text.
					if ( get_post_meta( $row_id, $key, false ) === $items ) {
						continue;
					}
					delete_post_meta( $row_id, $key );
					foreach ( $items as $item ) {
						add_post_meta( $row_id, $key, wp_slash( $item ) );
					}
				}
			}

			// Translated formulas aren't in Notion's values; Cortext
			// calculates them from the row's.
			if ( $has_formulas && $changed ) {
				FormulaMaterializer::recompute_row( $collection_id, $row_id );
			}

			if ( ! $failed ) {
				$result['seen'][] = $row_id;
			}
			// A row that failed to save is still in Notion, so it's stamped
			// and doesn't go to Trash.
			update_post_meta( $row_id, self::META_ROW_SYNC_RUN, $run_id );
			update_post_meta( $row_id, self::META_SYNC_OWNER, (string) $collection_id );
			foreach ( $files as $value ) {
				if ( null === $value['ids'] ) {
					$this->pending_files[] = array(
						'row_id'   => $row_id,
						'field_id' => $value['field_id'],
						'prop_id'  => $value['prop_id'],
						'label'    => (string) get_post_field( 'post_title', $value['field_id'] ),
						'counted'  => $is_new || $changed || $rejoined,
					);
				}
			}
			foreach ( $links as $link ) {
				// A row created or updated already counts as such, so links
				// that change only count for the others.
				$this->pending_links[] = $link + array(
					'row_id'  => $row_id,
					'counted' => $is_new || $changed || $rejoined,
				);
			}
			if ( $edited_in_notion || get_post_meta( (int) $row_id, self::META_ROW_HOLDS_DOCUMENTS, true ) ) {
				$result['content'][] = $row_id;
			}
			if ( $edited_in_notion ) {
				// Any other icon or a cover is a download, brought in with the
				// content.
				if ( ( null !== $icon && '' === $emoji ) || null !== $cover ) {
					$this->rows_needing_identity[] = $row_id;
				}
			}
		}

		// Without emails, people were matched by name only.
		$result['people_by_name'] = $missing_email;

		return $result;
	}

	/**
	 * The site users and guests a Notion people value names. A person
	 * becomes the member with their email when that member can open the
	 * document; anyone else, bots and groups included, comes in as a guest
	 * by name, with their email when Notion shares it.
	 *
	 * @param array $prop          Notion people, created by or last edited
	 *                             by property value.
	 * @param int   $document_id   Document the people go on.
	 * @param bool  $missing_email Set when Notion left out someone's email.
	 * @return array{users:int[],guests:array<int,array{name:string,email?:string}>}
	 */
	private function notion_people( array $prop, int $document_id, bool &$missing_email ): array {
		$people = self::is_single_person_property( $prop )
			? array( $prop[ $prop['type'] ] ?? null )
			: (array) ( $prop['people'] ?? array() );
		$guests = array();
		foreach ( $people as $person ) {
			if ( ! is_array( $person ) ) {
				continue;
			}
			// A user Notion sends without a type is one it can't share, so
			// like a person without an email, nobody can be matched.
			$type  = (string) ( $person['type'] ?? ( 'user' === ( $person['object'] ?? '' ) ? '' : 'group' ) );
			$email = 'person' === $type ? (string) ( $person['person']['email'] ?? '' ) : '';
			if ( ( 'person' === $type && '' === $email ) || '' === $type ) {
				$missing_email = true;
			}
			// Notion leaves the name out of users it can't share.
			$name = trim( (string) ( $person['name'] ?? '' ) );
			if ( '' === $name ) {
				$name = $email;
			}
			if ( '' === $name ) {
				continue;
			}
			$guests[] = '' === $email ? array( 'name' => $name ) : array(
				'name'  => $name,
				'email' => $email,
			);
		}

		$matched = PersonGuests::match_users( $guests, $document_id, array( $this, 'member_for_name' ) );
		return array(
			'users'  => array_values( array_unique( $matched['users'] ) ),
			'guests' => $matched['guests'],
		);
	}

	/**
	 * The documents that have each of these numbers in an ID property,
	 * in any status, keyed by number.
	 *
	 * @param int   $field_id ID property.
	 * @param int[] $numbers  Numbers to look for.
	 * @return array<int,int[]>
	 */
	private function id_holders( int $field_id, array $numbers ): array {
		if ( array() === $numbers ) {
			return array();
		}

		$key = "field-{$field_id}";
		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array_keys( get_post_stati() ),
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'     => $key,
						'value'   => array_map( 'strval', array_values( $numbers ) ),
						'compare' => 'IN',
					),
				),
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);
		update_meta_cache( 'post', $ids );

		$holders = array();
		foreach ( $ids as $id ) {
			$holders[ (int) get_post_meta( (int) $id, $key, true ) ][] = (int) $id;
		}
		return $holders;
	}

	/**
	 * Numbers the rows of a collection that have no number in one of its ID
	 * properties: documents added in Cortext before Notion had the property,
	 * and rows whose Notion number another document has. Runs once every
	 * row of the collection is in, so the counter is past Notion's numbers.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public function number_unnumbered_rows( int $collection_id ): void {
		foreach ( $this->build_field_map( $collection_id ) as $mapping ) {
			if ( UniqueIdField::TYPE === $mapping['type'] ) {
				UniqueIdField::number_existing_rows( $collection_id, (int) $mapping['id'] );
			}
		}
	}

	/**
	 * Rows from the last `import_rows` batch whose icon (other than an
	 * emoji) or cover still has to be brought in with `apply_identity`.
	 * Notion's file links expire, so the content phase asks Notion for the
	 * page again first.
	 *
	 * @return int[]
	 */
	public function rows_needing_identity(): array {
		return $this->rows_needing_identity;
	}

	/**
	 * Records a row that couldn't be saved.
	 *
	 * @param Report $report        The import's report.
	 * @param int    $collection_id Collection the row belongs to.
	 * @param string $title         Row title.
	 * @param string $error         Why it couldn't be saved.
	 */
	private function report_save_failed( Report $report, int $collection_id, string $title, string $error ): void {
		$report->add(
			Report::SAVE_FAILED,
			'document',
			$collection_id,
			1,
			'' === $title ? __( '(untitled)', 'cortext' ) : $title,
			Report::CAUSE_SAVE_ERROR,
			$error
		);
	}

	/**
	 * Brings an imported row's or page's icon and cover in line with its
	 * Notion page, except for an image or Notion icon or a cover Notion has,
	 * which `apply_identity` brings in: sets the emoji icon the page has now, and
	 * takes away the icon or cover the page no longer has, with their
	 * header blocks.
	 *
	 * @param int    $row_id   Row or page document ID.
	 * @param string $emoji    Stored form of the page's emoji icon, or empty.
	 * @param bool   $no_icon  Whether the page has no icon.
	 * @param bool   $no_cover Whether the page has no cover.
	 * @return bool Whether anything changed.
	 */
	public function follow_notion_identity( int $row_id, string $emoji, bool $no_icon, bool $no_cover ): bool {
		$content = (string) get_post_field( 'post_content', $row_id );
		$next    = $content;
		$changed = false;

		if ( '' !== $emoji && get_post_meta( $row_id, DocumentIdentity::META_KEY, true ) !== $emoji ) {
			update_post_meta( $row_id, DocumentIdentity::META_KEY, wp_slash( $emoji ) );
			$next    = DocumentIdentity::with_identity_blocks( $next, true, false );
			$changed = true;
		}
		if ( $no_icon && metadata_exists( 'post', $row_id, DocumentIdentity::META_KEY ) ) {
			delete_post_meta( $row_id, DocumentIdentity::META_KEY );
			$next    = DocumentIdentity::without_identity_block( $next, DocumentIconBlock::BLOCK_NAME );
			$changed = true;
		}
		if ( $no_cover && has_post_thumbnail( $row_id ) ) {
			delete_post_thumbnail( $row_id );
			$next    = DocumentIdentity::without_identity_block( $next, DocumentCoverBlock::BLOCK_NAME );
			$changed = true;
		}

		if ( $next !== $content ) {
			( new Documents() )->save(
				array(
					'id'      => $row_id,
					'content' => wp_slash( $next ),
				)
			);
		}
		return $changed;
	}

	/**
	 * Finds rows a source once had to make up an id for, now that it gives
	 * them their own: the source names the made-up id along
	 * (`cortext_made_up_id`). The row takes its own id from then on, so it
	 * isn't imported a second time. A row that left the collection is found
	 * too, and joins back like any row that left.
	 *
	 * @param int     $collection_id Collection document ID.
	 * @param array[] $rows          Rows the source gave.
	 * @param int[]   $existing      Row ids by page id, gaining the rows
	 *                               found this way.
	 * @param int[]   $returning     Row ids that left, by page id, gaining
	 *                               the ones found this way.
	 */
	private function adopt_made_up_rows( int $collection_id, array $rows, array &$existing, array &$returning ): void {
		$made_up = array();
		foreach ( $rows as $row ) {
			$page_id = (string) ( $row['id'] ?? '' );
			$old_id  = (string) ( $row['cortext_made_up_id'] ?? '' );
			if ( '' !== $old_id && $old_id !== $page_id && ! isset( $existing[ $page_id ] ) ) {
				$made_up[ $old_id ] = $page_id;
			}
		}
		if ( array() === $made_up ) {
			return;
		}
		$found = $this->rows_by_page_id( $collection_id, array_keys( $made_up ) );
		$left  = $this->rows_that_left( $collection_id, array_keys( array_diff_key( $made_up, $found ) ) );
		foreach ( $found + $left as $old_id => $row_id ) {
			$page_id              = $made_up[ $old_id ];
			$existing[ $page_id ] = $row_id;
			if ( isset( $left[ $old_id ] ) ) {
				$returning[ $page_id ] = $row_id;
			}
			update_post_meta( $row_id, self::META_ROW_PAGE_ID, $page_id );
		}
	}

	/**
	 * Rows of the collection imported from these Notion pages, in any
	 * status, keyed by page id.
	 *
	 * @param int      $collection_id Collection document ID.
	 * @param string[] $page_ids      Notion page ids.
	 * @return array<string,int>
	 */
	private function rows_by_page_id( int $collection_id, array $page_ids ): array {
		$page_ids = array_values( array_filter( $page_ids ) );
		if ( array() === $page_ids ) {
			return array();
		}

		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array_keys( get_post_stati() ),
				'tax_query'      => $this->collection_tax_query( $collection_id ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'     => self::META_ROW_PAGE_ID,
						'value'   => $page_ids,
						'compare' => 'IN',
					),
				),
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);
		update_meta_cache( 'post', $ids );

		$rows = array();
		foreach ( $ids as $id ) {
			$page_id = (string) get_post_meta( (int) $id, self::META_ROW_PAGE_ID, true );
			// The oldest row wins if a page came in twice.
			if ( ! isset( $rows[ $page_id ] ) || $rows[ $page_id ] > (int) $id ) {
				$rows[ $page_id ] = (int) $id;
			}
		}
		return $rows;
	}

	/**
	 * Rows this collection imported from these Notion pages that no longer
	 * have its trait, in any status, keyed by page id: rows an import took
	 * out when Notion dropped them (see `retire_missing_rows`), and rows
	 * whose trait was taken off in Cortext.
	 *
	 * @param int      $collection_id Collection document ID.
	 * @param string[] $page_ids      Notion page ids.
	 * @return array<string,int>
	 */
	private function rows_that_left( int $collection_id, array $page_ids ): array {
		$page_ids = array_values( array_filter( $page_ids ) );
		if ( array() === $page_ids ) {
			return array();
		}

		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array_keys( get_post_stati() ),
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'   => self::META_SYNC_OWNER,
						'value' => (string) $collection_id,
					),
					array(
						'key'     => self::META_ROW_PAGE_ID,
						'value'   => $page_ids,
						'compare' => 'IN',
					),
				),
				'fields'         => 'ids',
				'orderby'        => 'ID',
				'order'          => 'ASC',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);

		$rows = array();
		foreach ( $ids as $id ) {
			$rows[ (string) get_post_meta( (int) $id, self::META_ROW_PAGE_ID, true ) ] ??= (int) $id;
		}
		return $rows;
	}

	/**
	 * Files values of the last `import_rows` batch with a file that isn't in
	 * the media library yet, as `{ row_id, field_id, prop_id, label,
	 * counted }`. Copying is a download, so it waits for the content phase,
	 * which asks Notion for the page again since the file links that came
	 * with the row may have expired by then.
	 *
	 * @return array[]
	 */
	public function pending_files(): array {
		return $this->pending_files;
	}

	/**
	 * The files of a Notion `files` property value, leaving out any entry
	 * without an address.
	 *
	 * @param array $prop Notion property object on a page.
	 * @return array[] Notion file objects.
	 */
	public static function property_files( array $prop ): array {
		return array_values(
			array_filter(
				(array) ( $prop['files'] ?? array() ),
				static fn( $file ): bool => is_array( $file ) && '' !== MediaLibrary::file_url( $file )
			)
		);
	}

	/**
	 * The media library copies of these files, in order, or null when one
	 * of them hasn't been copied yet.
	 *
	 * @param array[] $files Notion file objects.
	 * @return int[]|null
	 */
	private function copied_files( array $files ): ?array {
		$library = new MediaLibrary();
		$ids     = array();
		foreach ( $files as $file ) {
			$id = $library->find( $file );
			if ( $id < 1 ) {
				return null;
			}
			$ids[] = $id;
		}
		return $ids;
	}

	/**
	 * Writes the files values whose files are all in the media library.
	 *
	 * @param int     $row_id Row document ID.
	 * @param array[] $files  Files values, as `import_rows` collects them.
	 * @return bool Whether any value changed.
	 */
	private function write_copied_files( int $row_id, array $files ): bool {
		$changed = false;
		foreach ( $files as $value ) {
			if ( null !== $value['ids'] && $this->write_files( $row_id, (int) $value['field_id'], $value['ids'] ) ) {
				$changed = true;
			}
		}
		return $changed;
	}

	/**
	 * Sets a row's files value to these attachments, in order, unless it
	 * already has them.
	 *
	 * @param int   $row_id   Row document ID.
	 * @param int   $field_id Files field ID.
	 * @param int[] $ids      Attachment IDs.
	 * @return bool Whether the value changed.
	 */
	public function write_files( int $row_id, int $field_id, array $ids ): bool {
		$ids    = array_values( array_unique( array_map( 'intval', $ids ) ) );
		$stored = array_map( 'intval', get_post_meta( $row_id, "field-{$field_id}", false ) );
		if ( $stored === $ids ) {
			return false;
		}
		( new FieldValueStore() )->write_value( $row_id, $field_id, 'files', $ids, null, (string) get_post_status( $row_id ) );
		return true;
	}

	/**
	 * Links the rows of the last `import_rows` batch still have to write,
	 * as `{ row_id, field_id, page_ids, more, counted }`, where `more` is the Notion
	 * property id when Notion cut the list short. They can't be written
	 * with the rows, since the rows they point to may not exist yet. When
	 * both sides of a relation pair came from Notion and are in the run,
	 * only one side's links come back, since writing them fills in the
	 * other.
	 *
	 * @return array[]
	 */
	public function pending_links(): array {
		return $this->pending_links;
	}

	/**
	 * How many links the last `import_relation()` left out because the row
	 * they point to wasn't imported.
	 */
	public function links_left_out(): int {
		return $this->links_left_out;
	}

	/**
	 * Writes a row's links to other imported rows, replacing the ones it
	 * had. Notion page ids that don't match a row of the target collection,
	 * like a page that wasn't shared with the integration, are left out.
	 *
	 * @param int      $row_id   Row document ID.
	 * @param int      $field_id Relation field ID.
	 * @param string[] $page_ids Linked Notion page ids, in order.
	 * @return bool|WP_Error Whether the links changed, or the save error.
	 */
	public function import_relation( int $row_id, int $field_id, array $page_ids ) {
		// A link to a row in Trash that's already stored stays, so restoring
		// the row brings it back.
		$ordered = $this->linkable_rows( (int) get_post_meta( $field_id, 'related_collection_id', true ), $page_ids );

		// A sub-item made in Cortext isn't in Notion's list, and leaving it
		// out would take it out of its parent.
		$sub_items = SubItems::settings( (int) get_post_meta( $field_id, 'related_collection_id', true ) );
		if ( null !== $sub_items && Relations::meta_key( $field_id ) === $sub_items['children_field'] ) {
			$made_here = array_filter( Relations::relation_values( $row_id, $field_id ), static fn( int $id ): bool => ! metadata_exists( 'post', $id, self::META_ROW_PAGE_ID ) );
			$ordered   = array_merge( $ordered, array_values( array_diff( $made_here, Relations::trashed_row_ids( $made_here ) ) ) );
		}

		// Links that are already as Notion has them aren't written again.
		// Stored links to rows in Trash don't count.
		$wanted  = Relations::normalize_row_ids( $ordered, Relations::relation_is_multiple( $field_id ) );
		$current = Relations::relation_values( $row_id, $field_id );
		if ( $wanted === $current || array_values( array_diff( $current, Relations::trashed_row_ids( $current ) ) ) === $wanted ) {
			return false;
		}
		$synced = Relations::sync_relation_value( $row_id, $field_id, $ordered );
		return $synced instanceof WP_Error ? $synced : true;
	}

	/**
	 * The imported rows Notion links to, in its order. A row in Trash can't
	 * be linked to, so it's left out rather than failing the other links.
	 *
	 * @param int      $collection_id Collection the links point to.
	 * @param string[] $page_ids      Linked Notion page ids.
	 * @return int[]
	 */
	private function linkable_rows( int $collection_id, array $page_ids ): array {
		$rows   = $this->rows_by_page_id( $collection_id, $page_ids );
		$hidden = get_post_stati( array( 'exclude_from_search' => true ) );
		$found  = array();

		$this->links_left_out = count( array_diff( $page_ids, array_keys( $rows ) ) );
		foreach ( $page_ids as $page_id ) {
			if ( isset( $rows[ $page_id ] ) && ! in_array( get_post_status( $rows[ $page_id ] ), $hidden, true ) ) {
				$found[] = $rows[ $page_id ];
			}
		}
		return $found;
	}

	/**
	 * Whether a row's title or Notion values differ from what Notion has.
	 *
	 * @param int                    $row_id       Row document ID.
	 * @param string                 $title        Title in Notion.
	 * @param array<string,mixed>    $single_meta  Values in Notion.
	 * @param string[]               $empty_keys   Values Notion has empty.
	 * @param array<string,string[]> $multi_values Multiselect values in Notion.
	 */
	private function row_differs( int $row_id, string $title, array $single_meta, array $empty_keys, array $multi_values ): bool {
		if ( get_post_field( 'post_title', $row_id ) !== $title ) {
			return true;
		}
		foreach ( $single_meta as $key => $value ) {
			if ( ! metadata_exists( 'post', $row_id, $key ) || (string) get_post_meta( $row_id, $key, true ) !== (string) $value ) {
				return true;
			}
		}
		foreach ( $empty_keys as $key ) {
			if ( metadata_exists( 'post', $row_id, $key ) ) {
				return true;
			}
		}
		foreach ( $multi_values as $key => $items ) {
			if ( array_map( 'strval', get_post_meta( $row_id, $key, false ) ) !== $items ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The relation property a database's views nest its sub-items by, or ''
	 * when they don't: Notion keeps that on each table view.
	 *
	 * @param array[] $views Notion views.
	 */
	public static function sub_items_property( array $views ): string {
		foreach ( $views as $view ) {
			$config = (array) ( $view['configuration']['subtasks'] ?? array() );
			if ( ! empty( $config['property_id'] ) && in_array( $config['display_mode'] ?? '', array( 'show', 'hidden' ), true ) ) {
				return self::decode_property_id( (string) $config['property_id'] );
			}
		}
		return '';
	}

	/**
	 * Turns a collection's sub-items on with the relation Notion nests them
	 * by, once its links are in. A collection that has sub-items already,
	 * on or off, stays as it is.
	 *
	 * Notion can name either side of the relation, and doesn't say which one
	 * holds the parent. It's the side limited to one page or, without a
	 * limit, the only one where no row links to several, which Cortext then
	 * limits to one.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $property_id   Decoded id of the Notion property.
	 * @return string Why they stay as a relation, or '': `sub_items_unclear`
	 *                when neither side can be told to be the parent, and
	 *                `sub_items_off` when the links don't fit in Cortext, where
	 *                a document has one parent and nests MAX_DEPTH levels.
	 */
	public function turn_on_sub_items( int $collection_id, string $property_id ): string {
		$field      = $this->build_field_map( $collection_id )[ $property_id ] ?? array();
		$field_id   = 'relation' === ( $field['type'] ?? '' ) ? (int) $field['id'] : 0;
		$reverse_id = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
		// A relation that wasn't imported is in the report already.
		if ( $reverse_id < 1 || null !== SubItems::settings( $collection_id ) ) {
			return '';
		}

		$links   = $this->links_between_rows( $collection_id, $field_id, $reverse_id );
		$several = array_filter( $links, static fn( array $rows ): bool => count( $rows ) > 0 && max( array_map( 'count', $rows ) ) > 1 );
		$parents = array_filter( array_keys( $links ), static fn( int $id ): bool => ! Relations::relation_is_multiple( $id ) );
		if ( 1 !== count( $parents ) ) {
			if ( array() === $several ) {
				return 'sub_items_unclear';
			}
			$parents = 1 === count( $several ) ? array_keys( array_diff_key( $links, $several ) ) : array();
		}
		$parent_id = (int) reset( $parents );
		if ( $parent_id < 1 || isset( $several[ $parent_id ] ) || ! self::nests( array_map( 'key', $links[ $parent_id ] ) ) ) {
			return 'sub_items_off';
		}

		update_post_meta( $parent_id, 'relation_multiple', '0' );
		SubItems::turn_on( $collection_id, $parent_id );
		return '';
	}

	/**
	 * The links between a collection's rows on both sides of a relation, as
	 * field => row => linked rows, the ids as keys.
	 *
	 * @param int $collection_id Collection document ID.
	 * @param int $field_id      One side of the relation.
	 * @param int $reverse_id    The other side.
	 * @return array<int,array<int,array<int,true>>>
	 */
	private function links_between_rows( int $collection_id, int $field_id, int $reverse_id ): array {
		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => 'any',
				'tax_query'      => $this->collection_tax_query( $collection_id ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);
		update_meta_cache( 'post', $ids );

		$links = array(
			$field_id   => array(),
			$reverse_id => array(),
		);
		foreach ( $ids as $id ) {
			foreach ( Relations::relation_values( (int) $id, $field_id ) as $linked_id ) {
				$links[ $field_id ][ (int) $id ][ $linked_id ]   = true;
				$links[ $reverse_id ][ $linked_id ][ (int) $id ] = true;
			}
			foreach ( Relations::relation_values( (int) $id, $reverse_id ) as $linked_id ) {
				$links[ $reverse_id ][ (int) $id ][ $linked_id ] = true;
				$links[ $field_id ][ $linked_id ][ (int) $id ]   = true;
			}
		}
		return $links;
	}

	/**
	 * Whether parents make a hierarchy Cortext can show: no loops, which
	 * would hide their rows, and no more than SubItems::MAX_DEPTH levels.
	 *
	 * @param array<int,int> $parents Parent of each row that has one.
	 */
	private static function nests( array $parents ): bool {
		foreach ( $parents as $parent_id ) {
			for ( $depth = 1; isset( $parents[ $parent_id ] ); $depth++ ) {
				if ( $depth >= SubItems::MAX_DEPTH ) {
					return false;
				}
				$parent_id = $parents[ $parent_id ];
			}
		}
		return true;
	}

	/**
	 * Takes the sub-items that stay out of a row about to move to Trash,
	 * which would take them along: Notion still has them, or they were made
	 * in Cortext.
	 *
	 * @param int   $row_id        Row Notion no longer has.
	 * @param int   $collection_id Collection document ID.
	 * @param int[] $going         Rows that move to Trash.
	 */
	private function keep_sub_items( int $row_id, int $collection_id, array $going ): void {
		$field_id = SubItems::children_field_id( $collection_id );
		$children = $field_id > 0 ? Relations::relation_values( $row_id, $field_id ) : array();
		$gone     = array_values( array_intersect( $children, $going ) );
		if ( $gone !== $children ) {
			Relations::sync_relation_value( $row_id, $field_id, $gone );
		}
	}

	/**
	 * Makes `$run_id` the collection's current import run. Only the current
	 * run moves rows to Trash, so when two imports of the same collection
	 * overlap, the older one doesn't take the rows the newer one has seen
	 * for deleted.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $run_id        Id of the run that starts.
	 */
	public function begin_run( int $collection_id, string $run_id ): void {
		update_post_meta( $collection_id, self::META_COLLECTION_RUN, $run_id );
	}

	/**
	 * Rows this collection's import brought in that run `$run_id` didn't
	 * see, because Notion no longer has them, leave the collection: a row
	 * that still lives in another collection loses only this one's trait,
	 * the way removing the trait by hand does, and any other row goes to
	 * Trash. A collection this one is a kind of doesn't count as another
	 * place, since the row is only in it for being in this one. A row that
	 * leaves stays this collection's, so it comes back if Notion has it
	 * again. Rows imported before their collection was recorded count as
	 * this one's. Documents that got the trait in Cortext, pages in the tree
	 * included, are left alone, and so are archived and locked rows and rows
	 * with a made-up id (`MADE_UP_ID_PREFIX`). Nothing moves when a newer
	 * run of the collection has started. Call it only after a run went
	 * through every row Notion has.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $run_id        Id of the run that just finished.
	 * @return array{trashed:int,left:int} Rows moved to Trash, and rows that
	 *                                     only left the collection.
	 */
	public function retire_missing_rows( int $collection_id, string $run_id ): array {
		$retired = array(
			'trashed' => 0,
			'left'    => 0,
		);
		if ( get_post_meta( $collection_id, self::META_COLLECTION_RUN, true ) !== $run_id ) {
			return $retired;
		}

		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => 'any',
				'tax_query'      => $this->collection_tax_query( $collection_id ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					'relation' => 'AND',
					array(
						'key'     => self::META_ROW_PAGE_ID,
						'compare' => 'EXISTS',
					),
					DocumentPlacement::outside_tree_meta_clause(),
					array(
						'relation' => 'OR',
						array(
							'key'   => self::META_SYNC_OWNER,
							'value' => (string) $collection_id,
						),
						array(
							'key'     => self::META_SYNC_OWNER,
							'compare' => 'NOT EXISTS',
						),
					),
					array(
						'relation' => 'OR',
						array(
							'key'     => self::META_ROW_SYNC_RUN,
							'value'   => $run_id,
							'compare' => '!=',
						),
						array(
							'key'     => self::META_ROW_SYNC_RUN,
							'compare' => 'NOT EXISTS',
						),
					),
				),
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'no_found_rows'  => true,
			)
		);

		$documents = new Documents();
		$going     = array();
		foreach ( $ids as $id ) {
			$id = (int) $id;
			if ( Documents::STATUS_ARCHIVED === get_post_status( $id ) || DocumentFreeze::is_frozen( $id ) ) {
				continue;
			}
			if ( str_starts_with( (string) get_post_meta( $id, self::META_ROW_PAGE_ID, true ), self::MADE_UP_ID_PREFIX ) ) {
				continue;
			}
			$others = array_values( array_diff( $documents->membership_ids( $id ), array( $collection_id ) ) );
			if ( self::lives_elsewhere( $others, $collection_id ) ) {
				$after = $documents->change_memberships( $id, $others );
				// A collection that's a kind of this one keeps it on the row.
				if ( is_array( $after ) && ! in_array( $collection_id, $after, true ) ) {
					update_post_meta( $id, self::META_SYNC_OWNER, (string) $collection_id );
					++$retired['left'];
				}
				continue;
			}
			$going[] = $id;
		}
		// All of them before any goes, since one takes every level under it.
		foreach ( $going as $id ) {
			$this->keep_sub_items( $id, $collection_id, $going );
		}
		foreach ( $going as $id ) {
			if ( 'trash' === get_post_status( $id ) || wp_trash_post( $id ) ) {
				++$retired['trashed'];
			}
		}
		return $retired;
	}

	/**
	 * Whether a row's other collections give it a live place besides
	 * `$collection_id`. The collections `$collection_id` is a kind of don't,
	 * unless another of them brings them too.
	 *
	 * @param int[] $others        The row's other collections.
	 * @param int   $collection_id Collection the row leaves.
	 */
	private static function lives_elsewhere( array $others, int $collection_id ): bool {
		$own = TraitHierarchy::closure( array_diff( $others, TraitHierarchy::ancestors( $collection_id ) ) );
		foreach ( $own as $other_id ) {
			if ( $other_id !== $collection_id && Documents::is_live_status( (string) get_post_status( $other_id ) ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Pages and collections the run answers for (see `belongs_to_run`) that
	 * it didn't see go to Trash, with what's nested under them. Documents
	 * another import brought in, or that were made in Cortext, stay where
	 * they are, and what's under them is still looked at. It
	 * follows the run's walk of the tree: what the run left alone
	 * (archived, locked, or that the user can't edit) stays, and so does
	 * everything under it, and nothing moves when a newer import of the page
	 * has started. Call it only after a run went through the whole tree.
	 *
	 * @param int    $root_id Page the import started from.
	 * @param string $run_id  Id of the run that just finished.
	 * @return int Pages and collections moved to Trash.
	 */
	public function trash_missing_pages( int $root_id, string $run_id ): int {
		if ( get_post_meta( $root_id, self::META_COLLECTION_RUN, true ) !== $run_id ) {
			return 0;
		}

		return $this->trash_missing_under( $root_id, $run_id );
	}

	/**
	 * Walks down from `$root_id`, sending to Trash what the import of
	 * `$root_id` answers for but run `$run_id` didn't see. The root is the
	 * page an import started from, or a row, which answers for the pages and
	 * collections inside it: the page sweep never reaches what's under a row.
	 *
	 * @param int    $root_id What the import started from, or the row.
	 * @param string $run_id  Id of the run.
	 * @return int How many documents went to Trash.
	 */
	public function trash_missing_under( int $root_id, string $run_id ): int {
		$trashed = 0;
		$parents = array( $root_id );
		while ( array() !== $parents ) {
			// Whole posts, so their status and meta come with them.
			$children = get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => 'any',
					'post_parent'    => array_shift( $parents ),
					'posts_per_page' => -1,
					'no_found_rows'  => true,
				)
			);
			foreach ( $children as $child ) {
				$id = (int) $child->ID;
				if ( ! $this->belongs_to_run( $id, $root_id, $run_id ) || get_post_meta( $id, self::META_ROW_SYNC_RUN, true ) === $run_id ) {
					$parents[] = $id;
					continue;
				}
				if (
					Documents::is_live_status( $child->post_status )
					&& ! DocumentFreeze::is_frozen( $id )
					&& current_user_can( 'edit_post', $id )
					&& wp_trash_post( $id )
				) {
					++$trashed;
				}
			}
		}
		return $trashed;
	}

	/**
	 * Whether a Notion template has to be written: it's new, or Notion
	 * edited it since the last import. A template deleted in Cortext isn't
	 * made again, and one changed there stays as it is, since templates have
	 * no revisions to go back to.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $page          The template's Notion page.
	 */
	public function needs_template( int $collection_id, array $page ): bool {
		$page_id = (string) ( $page['id'] ?? '' );
		$known   = self::known_templates( $collection_id );
		if ( ! isset( $known[ $page_id ] ) ) {
			return true;
		}
		if ( (string) ( $page['last_edited_time'] ?? '' ) === $known[ $page_id ] ) {
			return false;
		}
		$template_id = $this->find_template( $collection_id, $page_id );
		return $template_id > 0
			&& get_post_meta( $template_id, self::META_ROW_CONTENT_HASH, true ) === self::template_hash( ( new Templates() )->format_template( get_post( $template_id ) ) );
	}

	/**
	 * Hash of what an import writes in a template, to tell whether someone
	 * changed it since.
	 *
	 * @param array $template Template, from `Templates::format_template()`.
	 */
	private static function template_hash( array $template ): string {
		return md5( (string) wp_json_encode( array( $template['title'], $template['content'], $template['field_values'] ) ) );
	}

	/**
	 * Whether a collection can take its default template from Notion: this is
	 * the first time its templates are imported, and nobody picked one.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function takes_default_template( int $collection_id ): bool {
		return array() === self::known_templates( $collection_id )
			&& array() === get_posts(
				array(
					'post_type'      => Template::POST_TYPE,
					'post_status'    => 'any',
					'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
						array(
							'key'   => Template::META_COLLECTION_ID,
							'value' => (string) $collection_id,
						),
						array(
							'key'     => Template::META_IS_DEFAULT,
							'compare' => 'EXISTS',
						),
					),
					'fields'         => 'ids',
					'posts_per_page' => 1,
					'no_found_rows'  => true,
				)
			);
	}

	/**
	 * Creates or updates the template of a collection a Notion template
	 * stands for, with its title, body and the property values it fills in.
	 * Its rows have to exist already, since it can link to them.
	 *
	 * @param int        $collection_id Collection document ID.
	 * @param array      $page          The template's Notion page.
	 * @param array[]    $blocks        Its Notion blocks, each with its
	 *                                  fetched `children`.
	 * @param bool       $is_default    Whether a new template becomes the
	 *                                  collection's default.
	 * @param array|null $links         Set to the links to Notion pages that
	 *                                  weren't imported.
	 * @return array<string,array<string,int>>|WP_Error What didn't come
	 *         across, by `Report` reason, then kind, or the save error.
	 */
	public function import_template( int $collection_id, array $page, array $blocks, bool $is_default, ?array &$links = null ) {
		$converter = new BlockConverter(
			array( $this, 'find_imported_document' ),
			array( $this, 'block_view' ),
			fn( array $user ): int => (int) ( $this->member_for_user( $user, $collection_id )?->ID ?? 0 )
		);
		$page_id   = (string) ( $page['id'] ?? '' );
		$title     = trim( $this->page_title( $page ) );
		$payload   = array(
			'title'        => '' === $title ? __( 'Untitled template', 'cortext' ) : $title,
			'content'      => $converter->markups( $blocks )[0],
			'field_values' => $this->template_values( $collection_id, $page ),
		);
		$links     = $converter->links();

		$templates   = new Templates();
		$template_id = $this->find_template( $collection_id, $page_id );
		$saved       = $template_id > 0
			? $templates->update( $template_id, $payload )
			: $templates->create(
				$payload + array(
					'kind'          => Templates::KIND_ROW,
					'collection_id' => $collection_id,
				)
			);
		if ( $saved instanceof WP_Error ) {
			return $saved;
		}
		if ( 0 === $template_id ) {
			update_post_meta( $saved['id'], self::META_ROW_PAGE_ID, $page_id );
			if ( $is_default ) {
				// Someone who can't pick the default for everyone still gets
				// the template.
				$templates->update( $saved['id'], array( 'is_default' => true ) );
			}
		}
		update_post_meta( $saved['id'], self::META_ROW_CONTENT_HASH, self::template_hash( $saved ) );
		update_post_meta(
			$collection_id,
			self::META_COLLECTION_TEMPLATES,
			array( $page_id => (string) ( $page['last_edited_time'] ?? '' ) ) + self::known_templates( $collection_id )
		);

		$skipped = $converter->skipped();
		foreach ( array( 'icon', 'cover' ) as $kind ) {
			// Cortext templates have neither.
			if ( ! empty( $page[ $kind ] ) ) {
				$skipped[ Report::UNSUPPORTED_BLOCK ][ $kind ] = ( $skipped[ Report::UNSUPPORTED_BLOCK ][ $kind ] ?? 0 ) + 1;
			}
		}
		return $skipped;
	}

	/**
	 * The property values a Notion template fills in, keyed `field-<id>`,
	 * leaving out the ones it has empty and the ones Cortext works out or
	 * hands out for each row.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $page          The template's Notion page.
	 * @return array<string,mixed>
	 */
	private function template_values( int $collection_id, array $page ): array {
		$fields = $this->build_field_map( $collection_id );
		$values = array();
		foreach ( (array) ( $page['properties'] ?? array() ) as $prop ) {
			$field = is_array( $prop ) ? $fields[ self::decode_property_id( (string) ( $prop['id'] ?? '' ) ) ] ?? null : null;
			if ( null === $field || in_array( $prop['type'] ?? '', array( 'unique_id', 'files', 'created_by', 'last_edited_by', 'formula', 'rollup' ), true ) ) {
				continue;
			}
			if ( 'relation' === $field['type'] ) {
				$target = (int) get_post_meta( $field['id'], 'related_collection_id', true );
				$value  = $this->linkable_rows( $target, array_map( 'strval', array_column( (array) ( $prop['relation'] ?? array() ), 'id' ) ) );
			} elseif ( 'person' === $field['type'] ) {
				$missing_email = false;
				$value         = $this->notion_people( $prop, $collection_id, $missing_email )['users'];
			} else {
				$value = $this->cell_value( $prop, $field['type'] );
			}
			if ( null !== $value && '' !== $value && array() !== $value && false !== $value ) {
				$values[ 'field-' . $field['id'] ] = $value;
			}
		}
		return $values;
	}

	/**
	 * The template an import made from a Notion template, or 0.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $page_id       The template's Notion page id.
	 */
	private function find_template( int $collection_id, string $page_id ): int {
		$ids = get_posts(
			array(
				'post_type'      => Template::POST_TYPE,
				'post_status'    => 'any',
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'   => self::META_ROW_PAGE_ID,
						'value' => $page_id,
					),
					array(
						'key'   => Template::META_COLLECTION_ID,
						'value' => (string) $collection_id,
					),
				),
				'fields'         => 'ids',
				'posts_per_page' => 1,
				'no_found_rows'  => true,
			)
		);
		return (int) ( $ids[0] ?? 0 );
	}

	/**
	 * Edit times of the Notion templates imported into a collection, by
	 * page id.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array<string,string>
	 */
	private static function known_templates( int $collection_id ): array {
		$known = get_post_meta( $collection_id, self::META_COLLECTION_TEMPLATES, true );
		return is_array( $known ) ? $known : array();
	}

	/**
	 * `tax_query` for the rows of a collection.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private function collection_tax_query( int $collection_id ): array {
		return array(
			array(
				'taxonomy' => TraitTaxonomy::TAXONOMY,
				'field'    => 'term_id',
				'terms'    => array( TraitTaxonomy::term_id_for_trait( $collection_id ) ),
			),
		);
	}

	/**
	 * Writes a page's or row's Notion content as its body, after its header
	 * blocks (cover, icon, title and properties), when it differs from what
	 * the last import brought in. Notion wins: a body edited in Cortext is
	 * replaced, after it's saved as a revision so it can be restored.
	 *
	 * The body counts as changed when a view of a database on it changed in
	 * Notion, not when its collection's fields changed in Cortext.
	 *
	 * @param int        $row_id Document ID.
	 * @param array      $blocks The page's Notion blocks, each with its
	 *                           fetched `children`.
	 * @param array|null $notes  Set to what didn't come across from the
	 *                           views of databases linked on the page, as
	 *                           import notes with the collection they show.
	 * @param array|null $links  Set to the links to Notion pages that
	 *                           weren't imported, from
	 *                           `BlockConverter::links()`.
	 * @return array<string,array<string,int>>|WP_Error What didn't come
	 *                                                  across, by `Report`
	 *                                                  reason then Notion
	 *                                                  type, or the save
	 *                                                  error.
	 */
	public function import_content( int $row_id, array $blocks, ?array &$notes = null, ?array &$links = null ) {
		$converter                         = new BlockConverter(
			array( $this, 'find_imported_document' ),
			array( $this, 'block_view' ),
			fn( array $user ): int => (int) ( $this->member_for_user( $user, $row_id )?->ID ?? 0 )
		);
		list( $markup, $source, $earlier ) = $converter->markups( $blocks );
		$notes                             = $converter->notes();
		$links                             = $converter->links();
		$hash                              = '' === $markup ? '' : md5( self::without_signed_urls( $source ) );

		$content = (string) get_post_field( 'post_content', $row_id );
		$header  = self::header_blocks( $content );
		$stored  = (string) get_post_meta( $row_id, self::META_ROW_CONTENT_HASH, true );
		// Nothing changed in Notion, only what Cortext keeps from it, which
		// is no reason to replace a body someone edited here.
		$edited_here = null !== $earlier
			&& md5( self::without_signed_urls( $earlier[1] ) ) === $stored
			&& $header . self::with_collection_views( $earlier[0] ) !== $content;

		if ( $stored !== $hash && ! $edited_here ) {
			if ( $header !== $content ) {
				// Dated when the body it keeps was written, so the new body
				// right after still gets a revision of its own.
				$following = remove_filter( 'wp_insert_post_data', array( self::class, 'notion_edit_time' ), 20 );
				_wp_put_post_revision( get_post( $row_id ) );
				if ( $following ) {
					self::follow_notion_edit_times();
				}
			}
			$saved = ( new Documents() )->save(
				array(
					'id'      => $row_id,
					// `wp_update_post` expects slashed content.
					'content' => wp_slash( $header . self::with_collection_views( $markup ) ),
				)
			);
			if ( $saved instanceof WP_Error ) {
				return $saved;
			}
		}
		update_post_meta( $row_id, self::META_ROW_CONTENT_HASH, $hash );

		update_post_meta( $row_id, self::META_ROW_CONTENT_TIME, get_post_meta( $row_id, self::META_ROW_EDITED_TIME, true ) );

		return $converter->skipped();
	}

	/**
	 * Markup with each collection view a Notion page shows, which comes in
	 * bare, showing the columns of the collection's own first view, such as
	 * Created where Notion had it. Added after the body's hash, so a view
	 * changed in Cortext doesn't count as a change in Notion.
	 *
	 * @param string $markup Converted body.
	 */
	private static function with_collection_views( string $markup ): string {
		return (string) preg_replace_callback(
			'#<!-- wp:cortext/data-view \{"collectionId":(\d+)\} /-->#',
			static function ( array $found ): string {
				$collection_id = (int) $found[1];
				$view          = null !== ViewConfig::saved( $collection_id )
					? ViewConfig::for_collection( $collection_id )['view_list'][0]['view']
					: ViewConfig::owner_block_view( $collection_id );
				if ( null === $view ) {
					return $found[0];
				}
				return '<!-- wp:cortext/data-view ' . serialize_block_attributes(
					array(
						'collectionId' => $collection_id,
						'view'         => self::view_for_json( $view ),
					)
				) . ' /-->';
			},
			$markup
		);
	}

	/**
	 * Lets user mentions that come without an email be looked up in
	 * Notion, which only shares emails when asked for the user.
	 *
	 * @param Client $client Notion client.
	 */
	public function look_up_users_with( Client $client ): void {
		$this->users_client = $client;
	}

	/**
	 * Whether a Notion property holds one person, as Created by and Last
	 * edited by do.
	 *
	 * @param array $prop Notion property schema or value.
	 */
	public static function is_single_person_property( array $prop ): bool {
		return in_array( $prop['type'] ?? '', array( 'created_by', 'last_edited_by' ), true );
	}

	/**
	 * The member a Notion user is, by email, or by name when Notion doesn't
	 * share the email, as long as they can open the document.
	 *
	 * @param array $user        Notion user object.
	 * @param int   $document_id Document the person goes on.
	 */
	private function member_for_user( array $user, int $document_id ): ?WP_User {
		$email = $this->user_email( $user );
		return '' === $email
			? $this->member_for_name( (string) ( $user['name'] ?? '' ), $document_id )
			: PersonGuests::member_for_email( $email, $document_id );
	}

	/**
	 * The one member with this display name, when they can open the
	 * document. Exports and connections without access to emails only give
	 * names.
	 *
	 * @param string $name        Display name.
	 * @param int    $document_id Document the person goes on.
	 */
	public function member_for_name( string $name, int $document_id ): ?WP_User {
		$key = strtolower( trim( $name ) );
		if ( ! array_key_exists( $key, $this->members_by_name ) ) {
			$this->members_by_name[ $key ] = PersonGuests::member_for_name( $name, 0 );
		}
		$member = $this->members_by_name[ $key ];
		return null !== $member && People::can_open( $member, $document_id ) ? $member : null;
	}

	/**
	 * The email of a Notion user, from the user object or, when it has
	 * none, from Notion. '' when Notion doesn't share it.
	 *
	 * @param array $user Notion user object.
	 */
	private function user_email( array $user ): string {
		$email = (string) ( $user['person']['email'] ?? '' );
		$id    = (string) ( $user['id'] ?? '' );
		if ( '' !== $email || '' === $id || null === $this->users_client ) {
			return $email;
		}
		if ( ! array_key_exists( $id, $this->user_emails ) ) {
			$found  = $this->users_client->get( '/users/' . rawurlencode( $id ) );
			$status = is_wp_error( $found ) ? (int) ( $found->get_error_data()['status'] ?? 0 ) : 200;
			if ( 403 === $status ) {
				// The integration can't read users, so nobody else will come
				// back either.
				$this->users_client = null;
			}
			// A user Notion doesn't have, or won't show, is an answer. A rate
			// limit or a failed request isn't, so the next mention asks again.
			if ( is_wp_error( $found ) && 403 !== $status && 404 !== $status ) {
				return '';
			}
			$this->user_emails[ $id ] = is_array( $found ) ? (string) ( $found['person']['email'] ?? '' ) : '';
		}
		return $this->user_emails[ $id ];
	}

	/**
	 * The header blocks a document's content opens with: everything up to
	 * the end of its properties block, or nothing when it has none.
	 *
	 * @param string $content Post content.
	 */
	private static function header_blocks( string $content ): string {
		if ( ! preg_match( '#<!--\s+wp:' . preg_quote( DocumentPropertiesBlock::BLOCK_NAME, '#' ) . '(?=[\s/]).*?/-->#s', $content, $match, PREG_OFFSET_CAPTURE ) ) {
			return '';
		}
		return substr( $content, 0, $match[0][1] + strlen( $match[0][0] ) );
	}

	/**
	 * Markup without the query strings of files Notion hosts, which carry
	 * a signature that changes on every request.
	 *
	 * @param string $markup Converted markup.
	 */
	private static function without_signed_urls( string $markup ): string {
		return (string) preg_replace( '#(https://[^"\s?]*\.amazonaws\.com/[^"\s?]*)\?[^"\s<]*#', '$1', $markup );
	}

	/**
	 * The document a Notion page or database was imported as: a page or
	 * row for a page, a collection for a database or data source. When it
	 * was imported more than once, the latest copy, which is the one an
	 * import in progress is writing. 0 when there's none.
	 *
	 * @param string $notion_id Dashed lowercase Notion id.
	 */
	public function find_imported_document( string $notion_id ): int {
		if ( ! array_key_exists( $notion_id, $this->imported_documents ) ) {
			$this->imported_documents[ $notion_id ] = 0;
			foreach ( array( self::META_ROW_PAGE_ID, self::META_COLLECTION_DB_ID, self::META_COLLECTION_DS_ID ) as $key ) {
				$ids = get_posts(
					array(
						'post_type'      => Document::POST_TYPE,
						'post_status'    => 'any',
						'meta_key'       => $key, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
						'meta_value'     => $notion_id, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
						'fields'         => 'ids',
						'posts_per_page' => 1,
						'orderby'        => 'ID',
						'order'          => 'DESC',
						'no_found_rows'  => true,
					)
				);
				if ( array() !== $ids ) {
					$this->imported_documents[ $notion_id ] = (int) $ids[0];
					break;
				}
			}
		}
		return $this->imported_documents[ $notion_id ];
	}

	// ---------------------------------------------------------------
	// Schema mapping
	// ---------------------------------------------------------------

	/**
	 * Cortext type for a Notion property type, or null when we skip the
	 * field entirely at v1. `title` returns null because Notion's title
	 * becomes the row's `post_title`, not a separate Cortext field.
	 *
	 * @param string $notion_type One of Notion's property types.
	 */
	public static function cortext_type_for( string $notion_type ): ?string {
		switch ( $notion_type ) {
			case 'rich_text':
				return 'text';
			case 'number':
				return 'number';
			case 'select':
			case 'status':
				return 'select';
			case 'multi_select':
				return 'multiselect';
			case 'date':
				return 'date';
			case 'checkbox':
				return 'checkbox';
			case 'url':
				return 'url';
			case 'email':
				return 'email';
			case 'phone_number':
				return 'phone';
			case 'place':
				return PlaceValue::TYPE;
			case 'people':
			case 'created_by':
			case 'last_edited_by':
				return 'person';
			case 'unique_id':
				return UniqueIdField::TYPE;
			case 'files':
				return 'files';
			default:
				// Formulas may read properties created after the rest, so
				// `create_formulas` creates them.
				return null;
		}
	}

	/**
	 * Create one Cortext field for a Notion property. Returns the field id,
	 * 0 for clean skips (title, unsupported type), or a WP_Error only on an
	 * actual save failure. The caller attaches the returned id to the
	 * collection schema.
	 *
	 * @param int         $collection_id Collection the field belongs to.
	 * @param string      $name          Property display name.
	 * @param array       $prop          Notion property schema.
	 * @param string|null $cortext_type  Cortext type, when it doesn't follow
	 *                                   from the Notion type.
	 * @return int|WP_Error Field id, 0 on skip, WP_Error on hard failure.
	 */
	private function create_field( int $collection_id, string $name, array $prop, ?string $cortext_type = null ) {
		$notion_type = (string) ( $prop['type'] ?? '' );
		if ( '' === $notion_type || 'title' === $notion_type ) {
			return 0;
		}

		$cortext_type = $cortext_type ?? $this->cortext_type_for( $notion_type );
		if ( null === $cortext_type ) {
			return 0;
		}

		$payload = array(
			'title'         => self::property_title( $name ),
			'status'        => 'private',
			'type'          => $cortext_type,
			'collection_id' => $collection_id,
			'meta'          => array(
				self::META_FIELD_PROPERTY_ID => $this->decode_property_id( (string) ( $prop['id'] ?? '' ) ),
				self::META_FIELD_NOTION_TYPE => $notion_type,
			),
		);

		// Type-specific extras.
		if ( 'status' === $notion_type ) {
			$this->add_status_options( $payload, (array) ( $prop['status'] ?? array() ) );
		} elseif ( 'select' === $cortext_type ) {
			$payload['options'] = $this->map_options( (array) ( $prop['select']['options'] ?? array() ) );
		} elseif ( 'multiselect' === $cortext_type ) {
			$payload['options'] = $this->map_options( (array) ( $prop['multi_select']['options'] ?? array() ) );
		} elseif ( UniqueIdField::TYPE === $cortext_type ) {
			// The rows bring their Notion numbers, and the counter catches
			// up with them as they come in.
			$payload['meta'][ UniqueIdField::PREFIX_META ] = UniqueIdField::sanitize_prefix( $prop['unique_id']['prefix'] ?? '' );
			$payload['meta'][ UniqueIdField::LAST_META ]   = '0';
		} elseif ( 'number' === $cortext_type ) {
			$format                   = (string) ( $prop['number']['format'] ?? 'number' );
			$payload['number_format'] = (string) wp_json_encode( array( 'format' => $format ) );
		} elseif ( self::is_single_person_property( $prop ) ) {
			$payload['meta'][ Field::PERSON_SINGLE_META ] = '1';
		}

		$field_id = Field::save( $payload );
		if ( $field_id instanceof WP_Error ) {
			return $field_id;
		}

		return (int) $field_id;
	}

	/**
	 * Adds a Notion status property's options to a field payload and marks
	 * the field as a Status. Notion's three groups (To-do, In progress,
	 * Complete) are fixed and come in that order, so they map by position;
	 * each lists the option ids it holds, and an option in no group lands in
	 * the first one.
	 *
	 * @param array $payload Field payload, updated in place.
	 * @param array $status  Notion `status` property config.
	 */
	private function add_status_options( array &$payload, array $status ): void {
		$raw_options   = (array) ( $status['options'] ?? array() );
		$group_by_name = $this->status_groups_by_name( $status );

		$options = $this->map_options( $raw_options );
		foreach ( $options as &$option ) {
			if ( isset( $group_by_name[ $option['value'] ] ) ) {
				$option['group'] = $group_by_name[ $option['value'] ];
			}
		}
		unset( $option );

		$payload['options']                = OptionGroups::assign( $options, true );
		$payload[ OptionGroups::META_KEY ] = '1';
		if ( count( $options ) > 0 ) {
			$payload['default'] = OptionGroups::default_meta( $payload['options'] );
		}
	}

	/**
	 * Maps each option of a Notion status property, by name, to the Cortext
	 * group it sits in. Notion's three groups come in workflow order and each
	 * lists the option ids it holds; an option in no group is left out.
	 *
	 * @param array $status Notion `status` property config.
	 * @return array<string,string> Option name => group id.
	 */
	private function status_groups_by_name( array $status ): array {
		$groups        = array_values( (array) ( $status['groups'] ?? array() ) );
		$group_by_name = array();
		foreach ( (array) ( $status['options'] ?? array() ) as $raw ) {
			if ( ! is_array( $raw ) ) {
				continue;
			}
			foreach ( OptionGroups::IDS as $index => $group_id ) {
				$option_ids = array_map( 'strval', (array) ( $groups[ $index ]['option_ids'] ?? array() ) );
				if ( in_array( (string) ( $raw['id'] ?? '' ), $option_ids, true ) ) {
					$group_by_name[ (string) ( $raw['name'] ?? '' ) ] = $group_id;
					break;
				}
			}
		}
		return $group_by_name;
	}

	/**
	 * Map Notion `select` / `multi_select` / `status` options to the
	 * Cortext `[{value, label, color}]` shape. Notion colors carry
	 * through verbatim — palette names like `red`, `blue`, etc. line up
	 * close enough with Cortext's option colors for now.
	 *
	 * @param array $notion_options Notion option records.
	 */
	private function map_options( array $notion_options ): array {
		$out = array();
		foreach ( $notion_options as $opt ) {
			if ( ! is_array( $opt ) ) {
				continue;
			}
			$name = (string) ( $opt['name'] ?? '' );
			if ( '' === $name ) {
				continue;
			}
			$out[] = array(
				'value' => $name,
				'label' => $name,
				'color' => (string) ( $opt['color'] ?? 'default' ),
			);
		}
		return $out;
	}

	// ---------------------------------------------------------------
	// Row writes
	// ---------------------------------------------------------------

	/**
	 * Build a `decoded_property_id => { id: field_post_id, type }` map
	 * from a collection's attached field posts.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array<string,array{id:int,type:string}>
	 */
	public function build_field_map( int $collection_id ): array {
		$map = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			$prop_id = (string) get_post_meta( $field_id, self::META_FIELD_PROPERTY_ID, true );
			if ( '' === $prop_id ) {
				continue;
			}
			$type = (string) get_post_meta( $field_id, 'type', true );
			if ( '' === $type ) {
				continue;
			}
			$map[ $prop_id ] = array(
				'id'     => $field_id,
				'type'   => $type,
				'writes' => 'relation' === $type && self::writes_relation( $field_id ),
			);
		}
		return $map;
	}

	/**
	 * Whether rows write their links through this relation field. When
	 * both sides of a pair came from Notion, only the side created first
	 * writes; the other side fills in from it.
	 *
	 * @param int $field_id Relation field ID.
	 */
	private static function writes_relation( int $field_id ): bool {
		$reverse_id = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
		return $reverse_id > $field_id || '' === (string) get_post_meta( $reverse_id, self::META_FIELD_PROPERTY_ID, true );
	}

	/**
	 * Stored `"lat,lon"` of a Notion place value, or '' when it has none.
	 *
	 * @param array $prop Notion property value.
	 */
	private static function place_coords( array $prop ): string {
		$place = is_array( $prop['place'] ?? null ) ? $prop['place'] : array();
		return PlaceValue::format_coords( $place['lat'] ?? null, $place['lon'] ?? null );
	}

	/**
	 * Address of a Notion place value, or '' when it has none. A place
	 * without a name shows its address as its text, so it isn't kept twice.
	 *
	 * @param array $prop Notion property value.
	 */
	private static function place_address( array $prop ): string {
		$place = is_array( $prop['place'] ?? null ) ? $prop['place'] : array();
		return '' === trim( (string) ( $place['name'] ?? '' ) ) ? '' : TextValue::normalize( $place['address'] ?? '' );
	}

	/**
	 * Whether the collection on the other side of a relation isn't being
	 * imported by this run, so this side writes the links even when the
	 * other side was created first: a two-way Notion relation holds the
	 * same links on both sides.
	 *
	 * @param int    $field_id Relation field ID.
	 * @param string $run_id   Id of the import run.
	 */
	private static function other_side_outside_run( int $field_id, string $run_id ): bool {
		$target = (int) get_post_meta( $field_id, 'related_collection_id', true );
		return get_post_meta( $target, self::META_COLLECTION_RUN, true ) !== $run_id;
	}

	/**
	 * Convert a Notion property payload to its Cortext-shaped value.
	 *
	 * @param array  $prop         Notion property object on a row.
	 * @param string $cortext_type Target Cortext field type.
	 * @return mixed
	 */
	private function cell_value( array $prop, string $cortext_type ) {
		$type = (string) ( $prop['type'] ?? '' );

		switch ( $type ) {
			case 'rich_text':
				return $this->plain_text( $prop['rich_text'] ?? array() );
			case 'number':
				return isset( $prop['number'] ) && is_numeric( $prop['number'] )
					? (float) $prop['number']
					: null;
			case 'select':
				return $prop['select']['name'] ?? null;
			case 'multi_select':
				$names = array();
				foreach ( (array) ( $prop['multi_select'] ?? array() ) as $entry ) {
					if ( isset( $entry['name'] ) ) {
						$names[] = (string) $entry['name'];
					}
				}
				return $names;
			case 'status':
				return $prop['status']['name'] ?? null;
			case 'date':
				if ( empty( $prop['date']['start'] ) ) {
					return null;
				}
				$value = DateValue::join( self::date_text( $prop['date'], 'start' ), empty( $prop['date']['end'] ) ? null : self::date_text( $prop['date'], 'end' ) );
				return in_array( $cortext_type, array( 'date', 'datetime' ), true ) ? DateValue::normalize( $value, $cortext_type ) : $value;
			case 'checkbox':
				return ! empty( $prop['checkbox'] );
			case 'url':
				return $prop['url'] ?? null;
			case 'email':
				return $prop['email'] ?? null;
			case 'phone_number':
				return $prop['phone_number'] ?? null;
			case 'place':
				// The coordinates and the address are read apart, by
				// `place_coords` and `place_address`.
				$place = is_array( $prop['place'] ?? null ) ? $prop['place'] : array();
				foreach ( array( $place['name'] ?? '', $place['address'] ?? '' ) as $text ) {
					if ( '' !== trim( (string) $text ) ) {
						return (string) $text;
					}
				}
				$coords = self::place_coords( $prop );
				return '' === $coords ? null : str_replace( ',', ', ', $coords );
			case 'unique_id':
				$number = $prop['unique_id']['number'] ?? null;
				return is_numeric( $number ) ? (string) (int) $number : null;
			case 'people':
				// A people property imported before as text keeps the
				// names.
				return self::person_names( (array) ( $prop['people'] ?? array() ) );
			case 'created_by':
			case 'last_edited_by':
				return self::person_names( array( $prop[ $type ] ?? null ) );
			case 'formula':
				$formula = $prop['formula'] ?? array();
				$inner   = (string) ( $formula['type'] ?? '' );
				if ( '' === $inner || ! array_key_exists( $inner, $formula ) ) {
					return null;
				}
				$value = $formula[ $inner ];
				switch ( $cortext_type ) {
					case 'number':
						return is_numeric( $value ) ? (float) $value : null;
					case 'checkbox':
						return (bool) $value;
					case 'date':
					case 'datetime':
						return $value['start'] ?? null;
				}
				if ( is_array( $value ) ) {
					return wp_json_encode( $value );
				}
				if ( is_bool( $value ) ) {
					return $value ? '1' : '0';
				}
				return null === $value ? null : (string) $value;
			case 'rollup':
				$rollup = $prop['rollup'] ?? array();
				switch ( (string) ( $rollup['type'] ?? '' ) ) {
					case 'number':
						return is_numeric( $rollup['number'] ?? null ) ? (float) $rollup['number'] : null;
					case 'date':
						return $this->cell_value( $rollup, $cortext_type );
					case 'array':
						return $this->rollup_list_text( (array) ( $rollup['array'] ?? array() ) );
				}
				return null;
			case 'title':
				// In a rollup that shows the related rows' titles.
				return $this->plain_text( $prop['title'] ?? array() );
		}

		// Defensive default — should never hit for v1 mapped types but
		// keeps unmapped types from blowing up if mapping changes.
		unset( $cortext_type );
		return null;
	}

	/**
	 * The values of a rollup that shows each related row's value, like
	 * their titles, as one line of text. Values Cortext can't name, like
	 * the pages of a relation, are left out.
	 *
	 * @param array $items Notion property values, one per related row.
	 */
	private function rollup_list_text( array $items ): ?string {
		$texts = array();
		foreach ( $items as $item ) {
			$value = is_array( $item ) ? $this->cell_value( $item, 'text' ) : null;
			if ( is_bool( $value ) ) {
				$value = $value ? __( 'Yes', 'cortext' ) : __( 'No', 'cortext' );
			}
			foreach ( (array) $value as $text ) {
				if ( '' !== trim( (string) $text ) ) {
					$texts[] = (string) $text;
				}
			}
		}
		return array() === $texts ? null : implode( ', ', $texts );
	}

	// ---------------------------------------------------------------
	// Small string helpers
	// ---------------------------------------------------------------

	/**
	 * The name a Notion property takes in Cortext. One named like a
	 * built-in property, such as Notion's own Created by, gets a suffix,
	 * since formulas read that name as the built-in and the property list
	 * would show it twice.
	 *
	 * @param string $name Property name in Notion.
	 */
	public static function property_title( string $name ): string {
		return Compiler::is_system_prop( $name )
			/* translators: %s: name of a property imported from Notion, such as "Created by". */
			? sprintf( __( '%s (Notion)', 'cortext' ), $name )
			: $name;
	}

	/**
	 * Names of Notion users, comma-separated. Names only: people in Cortext
	 * aren't Notion users. Notion leaves the name out of users it can't
	 * share.
	 *
	 * @param array $users Notion user objects.
	 */
	private static function person_names( array $users ): string {
		$names = array();
		foreach ( $users as $person ) {
			if ( is_array( $person ) && '' !== (string) ( $person['name'] ?? '' ) ) {
				$names[] = (string) $person['name'];
			}
		}
		return implode( ', ', $names );
	}

	/**
	 * Best-effort title for a Notion data source.
	 *
	 * @param array $data_source Notion data-source payload.
	 */
	private function data_source_title( array $data_source ): string {
		$title = '';
		if ( ! empty( $data_source['title'] ) && is_array( $data_source['title'] ) ) {
			$title = $this->plain_text( $data_source['title'] );
		}
		return '' === $title ? __( '(untitled)', 'cortext' ) : $title;
	}

	/**
	 * Pluck the title from a Notion page's properties. Standalone pages and
	 * rows both keep it in their one `title` property.
	 *
	 * @param array $page Notion page payload.
	 */
	public function page_title( array $page ): string {
		foreach ( ( $page['properties'] ?? array() ) as $prop ) {
			if ( is_array( $prop ) && 'title' === ( $prop['type'] ?? '' ) ) {
				return $this->plain_text( $prop['title'] ?? array() );
			}
		}
		return '';
	}

	/**
	 * Counts what a row's value loses on the way in: the formatting and
	 * links of a text, which a text property here doesn't have, and people
	 * Notion may have cut short.
	 *
	 * @param Report $report        Report to record it in.
	 * @param int    $collection_id Collection document ID.
	 * @param int    $field_id      Field the value goes in.
	 * @param array  $prop          Notion property object on a row.
	 */
	private function report_value_losses( Report $report, int $collection_id, int $field_id, array $prop ): void {
		$type = (string) ( $prop['type'] ?? '' );
		if ( 'rich_text' === $type && self::has_formatting( (array) ( $prop['rich_text'] ?? array() ) ) ) {
			$report->add( Report::FORMATTING_NOT_IMPORTED, $type, $collection_id, 1, get_post_field( 'post_title', $field_id ) );
		} elseif ( 'people' === $type && self::NOTION_PEOPLE_LIMIT === count( (array) ( $prop['people'] ?? array() ) ) ) {
			$report->add( Report::PEOPLE_LIMIT, $type, $collection_id, 1, get_post_field( 'post_title', $field_id ) );
		}
	}

	/**
	 * Whether a Notion text has more than its plain text says: a format, a
	 * color, an equation, or a link under other words than its address.
	 *
	 * @param array $fragments Notion `rich_text` array.
	 */
	private static function has_formatting( array $fragments ): bool {
		foreach ( $fragments as $fragment ) {
			if ( ! is_array( $fragment ) ) {
				continue;
			}
			$annotations = (array) ( $fragment['annotations'] ?? array() );
			$color       = (string) ( $annotations['color'] ?? 'default' );
			unset( $annotations['color'] );
			$href = rtrim( (string) ( $fragment['href'] ?? '' ), '/' );
			if ( 'default' !== $color
				|| array() !== array_filter( $annotations )
				|| 'equation' === ( $fragment['type'] ?? '' )
				|| ( '' !== $href && rtrim( (string) ( $fragment['plain_text'] ?? '' ), '/' ) !== $href ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Join an array of Notion rich-text fragments into plain text.
	 *
	 * @param array $fragments Notion `rich_text` (or `title`) array.
	 */
	private function plain_text( array $fragments ): string {
		$out = '';
		foreach ( $fragments as $fragment ) {
			if ( is_array( $fragment ) && isset( $fragment['plain_text'] ) ) {
				$out .= (string) $fragment['plain_text'];
			}
		}
		return $out;
	}

	/**
	 * Notion returns property IDs URL-encoded inside property objects so
	 * they're safe for path params. We store the decoded form everywhere
	 * so callers can compare with view-config or query results without
	 * per-site encoding logic.
	 *
	 * @param string $id URL-encoded property id from Notion.
	 */
	public static function decode_property_id( string $id ): string {
		if ( '' === $id ) {
			return '';
		}
		$decoded = rawurldecode( $id );
		return false === $decoded ? $id : $decoded;
	}
}
