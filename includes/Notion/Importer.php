<?php
/**
 * Server-side Notion → Cortext importer.
 *
 * Lives in two halves the controller drives separately:
 *   - `create_collection`: takes a Notion data-source payload and creates
 *     the Cortext collection document + per-property fields, then designates
 *     the document a collection (its mirror trait term), and stores Notion
 *     UUIDs in postmeta as breadcrumbs for v2 work.
 *   - `import_rows`: takes a batch of Notion `/query` results and inserts
 *     them as row documents tagged with the collection's trait term, with
 *     their property values mapped to `field-<id>` postmeta.
 *   - `create_page`: creates a document in the page tree for a standalone
 *     Notion page, under the document its Notion parent became.
 *   - `import_content`: takes a page's or row's fetched Notion block tree
 *     and writes it as the document's body, after the header blocks.
 *
 * Everything is a `crtxt_document`: a collection is a document designated by
 * its mirror term in the `crtxt_trait` taxonomy (its schema lives in
 * `cortext_fields`), and a row is a document tagged with that term (its values
 * live in `field-<id>` meta). Creation routes through `Documents::save` and
 * `Field::save` so the importer never reimplements the document/field write
 * paths.
 *
 * Field mapping is intentionally conservative: relations, rollups,
 * files etc. are skipped at v1 and recorded in the import's `Report`, like
 * rows that fail to save, and people come across as their names.
 * Breadcrumbs on the collection (data-source id) and on each field (Notion
 * property id + original Notion type) let a future pass enrich the schema
 * without a re-import.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Import\Report;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use WP_Error;

final class Importer {

	public const META_COLLECTION_DS_ID    = 'cortext_notion_data_source_id';
	public const META_COLLECTION_DB_ID    = 'cortext_notion_parent_database_id';
	public const META_COLLECTION_IMPORTED = 'cortext_notion_imported_at';
	public const META_FIELD_PROPERTY_ID   = 'cortext_notion_property_id';
	public const META_FIELD_NOTION_TYPE   = 'cortext_notion_type';
	public const META_ROW_PAGE_ID         = 'cortext_notion_page_id';

	/**
	 * Seconds to wait for an icon or cover image to download.
	 */
	private const IMAGE_DOWNLOAD_TIMEOUT = 10;

	/**
	 * Documents found by Notion id during this request.
	 *
	 * @var array<string,int>
	 */
	private array $imported_documents = array();

	/**
	 * Hook breadcrumb meta keys onto `init` so they're visible via REST. All
	 * three subjects (collection, field, row) live on static post types now,
	 * so every key registers here.
	 */
	public function register(): void {
		add_action( 'init', array( $this, 'register_breadcrumb_meta' ) );
	}

	/**
	 * Register the breadcrumb meta keys so REST consumers can read them.
	 * Collection and row breadcrumbs both live on `crtxt_document`; field
	 * breadcrumbs live on `crtxt_field`.
	 */
	public function register_breadcrumb_meta(): void {
		foreach (
			array(
				self::META_COLLECTION_DS_ID,
				self::META_COLLECTION_DB_ID,
				self::META_COLLECTION_IMPORTED,
				self::META_ROW_PAGE_ID,
			) as $key
		) {
			register_post_meta(
				Document::POST_TYPE,
				$key,
				array(
					'type'         => 'string',
					'single'       => true,
					'show_in_rest' => true,
				)
			);
		}

		foreach (
			array(
				self::META_FIELD_PROPERTY_ID,
				self::META_FIELD_NOTION_TYPE,
			) as $key
		) {
			register_post_meta(
				Field::POST_TYPE,
				$key,
				array(
					'type'         => 'string',
					'single'       => true,
					'show_in_rest' => true,
				)
			);
		}
	}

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
			$field_id = $this->create_field( (string) $name, $prop );
			if ( $field_id instanceof WP_Error ) {
				$this->discard_partial_collection( (int) $collection_id, $field_ids );
				return $field_id;
			}
			if ( $field_id > 0 ) {
				$field_ids[] = $field_id;
			} elseif ( 'title' !== ( $prop['type'] ?? '' ) ) {
				$report->add(
					Report::UNSUPPORTED_PROPERTY,
					(string) ( $prop['type'] ?? '' ),
					(int) $collection_id,
					1,
					(string) $name
				);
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

		return (int) $collection_id;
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
		foreach ( $field_ids as $field_id ) {
			wp_delete_post( (int) $field_id, true );
		}
		wp_delete_post( $collection_id, true );
	}

	/**
	 * Creates the document a standalone Notion page becomes, in the page
	 * tree under `$parent_id`. Its icon, cover and content come later.
	 *
	 * @param string $title     Page title.
	 * @param string $notion_id Notion page id.
	 * @param int    $parent_id Parent document, 0 for the top of the tree.
	 * @return int|WP_Error Document ID or error.
	 */
	public function create_page( string $title, string $notion_id, int $parent_id = 0 ) {
		return ( new Documents() )->save(
			array(
				'title'  => $title,
				'status' => 'private',
				'parent' => $parent_id,
				'meta'   => array( self::META_ROW_PAGE_ID => $notion_id ),
			)
		);
	}

	/**
	 * Gives a document the icon and cover of the Notion page or database it
	 * came from. Emoji icons are stored as they are; image icons and covers
	 * are copied into the media library, since the cover shows the featured
	 * image and Notion's own file links expire.
	 *
	 * @param int        $document_id Document ID.
	 * @param array|null $icon        Notion `icon` object.
	 * @param array|null $cover       Notion `cover` object.
	 * @return array<string,array<string,int>> What couldn't be brought in,
	 *                                         by `Report` reason, then
	 *                                         `icon` or `cover`.
	 */
	public function apply_identity( int $document_id, ?array $icon, ?array $cover ): array {
		$skipped   = array();
		$has_icon  = false;
		$has_cover = false;

		if ( null !== $icon ) {
			$value = '';
			if ( 'emoji' === ( $icon['type'] ?? '' ) ) {
				$value = (string) wp_json_encode(
					array(
						'type'  => 'emoji',
						'value' => (string) ( $icon['emoji'] ?? '' ),
					),
					JSON_UNESCAPED_UNICODE
				);
			} else {
				$image = $this->copy_image( $this->file_url( $icon ), $document_id );
				if ( $image > 0 ) {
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
				$skipped[ Report::IMAGE_NOT_COPIED ]['icon'] = 1;
			} else {
				update_post_meta( $document_id, DocumentIdentity::META_KEY, wp_slash( $value ) );
				$has_icon = true;
			}
		}

		if ( null !== $cover ) {
			$image = $this->copy_image( $this->file_url( $cover ), $document_id );
			if ( $image > 0 && set_post_thumbnail( $document_id, $image ) ) {
				$has_cover = true;
			} else {
				$skipped[ Report::IMAGE_NOT_COPIED ]['cover'] = 1;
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
	 * Copies an image into the media library, attached to the document.
	 * Returns the attachment ID, or 0 when the download or upload fails.
	 *
	 * @param string $url         Image address.
	 * @param int    $document_id Document the image belongs to.
	 */
	private function copy_image( string $url, int $document_id ): int {
		if ( '' === $url ) {
			return 0;
		}

		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';

		$tmp = download_url( $url, self::IMAGE_DOWNLOAD_TIMEOUT );
		if ( is_wp_error( $tmp ) ) {
			return 0;
		}

		// Covers from image services often have no extension in their
		// address; name the file after what was downloaded.
		$name = sanitize_file_name( basename( (string) wp_parse_url( $url, PHP_URL_PATH ) ) );
		if ( ! preg_match( '/\.(jpe?g|png|gif|webp|avif)$/i', $name ) ) {
			$mime      = wp_get_image_mime( $tmp );
			$extension = false === $mime ? false : wp_get_default_extension_for_mime_type( $mime );
			if ( false === $extension ) {
				wp_delete_file( $tmp );
				return 0;
			}
			$name = ( '' === $name ? 'notion-image' : $name ) . '.' . $extension;
		}

		$attachment_id = media_handle_sideload(
			array(
				'name'     => $name,
				'tmp_name' => $tmp,
			),
			$document_id
		);
		if ( is_wp_error( $attachment_id ) ) {
			wp_delete_file( $tmp );
			return 0;
		}

		return (int) $attachment_id;
	}

	/**
	 * The address of a Notion file object: an uploaded file or an external
	 * link. Other kinds, such as Notion's own icons, have none.
	 *
	 * @param array $file Notion file object.
	 */
	private function file_url( array $file ): string {
		$type = (string) ( $file['type'] ?? '' );
		if ( 'file' !== $type && 'external' !== $type ) {
			return '';
		}
		return (string) ( $file[ $type ]['url'] ?? '' );
	}

	/**
	 * Insert a batch of Notion rows into a Cortext collection.
	 *
	 * @param int    $collection_id Cortext collection document ID.
	 * @param array  $raw_rows      Notion `/query` results (page objects).
	 * @param Report $report        Collects the rows that fail to save.
	 * @return int[]                IDs of the rows inserted.
	 */
	public function import_rows( int $collection_id, array $raw_rows, Report $report ): array {
		if ( ! Document::is_collection( $collection_id ) ) {
			return array();
		}

		$documents = new Documents();
		$field_map = $this->build_field_map( $collection_id );

		$row_ids = array();
		foreach ( $raw_rows as $row ) {
			if ( ! is_array( $row ) ) {
				continue;
			}

			$title   = $this->page_title( $row );
			$page_id = (string) ( $row['id'] ?? '' );

			// Single-valued cell meta rides along on the row create through
			// `meta`; multiselect needs one meta row per value, so collect
			// those and write them after the document exists.
			$single_meta  = array( self::META_ROW_PAGE_ID => $page_id );
			$multi_values = array();
			foreach ( ( $row['properties'] ?? array() ) as $prop ) {
				if ( ! is_array( $prop ) ) {
					continue;
				}
				$prop_id = $this->decode_property_id( (string) ( $prop['id'] ?? '' ) );
				if ( '' === $prop_id || ! isset( $field_map[ $prop_id ] ) ) {
					continue;
				}
				$mapping = $field_map[ $prop_id ];
				$value   = $this->cell_value( $prop, $mapping['type'] );
				$key     = "field-{$mapping['id']}";

				if ( 'multiselect' === $mapping['type'] ) {
					$multi_values[ $key ] = is_array( $value ) ? $value : array();
					continue;
				}
				if ( null === $value || '' === $value ) {
					continue;
				}
				$single_meta[ $key ] = $value;
			}

			$row_id = $documents->save(
				array(
					'title'  => $title,
					'status' => 'private',
					'trait'  => $collection_id,
					'meta'   => $single_meta,
				)
			);

			if ( $row_id instanceof WP_Error || $row_id < 1 ) {
				$report->add(
					Report::SAVE_FAILED,
					'document',
					$collection_id,
					1,
					'' === $title ? __( '(untitled)', 'cortext' ) : $title
				);
				continue;
			}

			foreach ( $multi_values as $key => $items ) {
				delete_post_meta( (int) $row_id, $key );
				foreach ( $items as $item ) {
					if ( null !== $item && '' !== $item ) {
						add_post_meta( (int) $row_id, $key, (string) $item );
					}
				}
			}

			$row_ids[] = (int) $row_id;
		}

		return $row_ids;
	}

	/**
	 * Writes a page's or row's Notion content as its body, after the blocks
	 * the document already has (the locked header blocks).
	 *
	 * @param int   $row_id Document ID.
	 * @param array $blocks The page's Notion blocks, each with its fetched
	 *                      `children`.
	 * @return array<string,array<string,int>>|WP_Error What didn't come
	 *                                                  across, by `Report`
	 *                                                  reason then Notion
	 *                                                  type, or the save
	 *                                                  error.
	 */
	public function import_content( int $row_id, array $blocks ) {
		$converter = new BlockConverter( array( $this, 'find_imported_document' ) );
		$markup    = $converter->to_markup( $blocks );
		if ( '' === $markup ) {
			return $converter->skipped();
		}

		$saved = ( new Documents() )->save(
			array(
				'id'      => $row_id,
				// `wp_update_post` expects slashed content.
				'content' => wp_slash( (string) get_post_field( 'post_content', $row_id ) . $markup ),
			)
		);
		if ( $saved instanceof WP_Error ) {
			return $saved;
		}

		return $converter->skipped();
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
	private function cortext_type_for( string $notion_type ): ?string {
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
				return 'text';
			case 'formula':
			case 'people':
				return 'text';
			default:
				return null;
		}
	}

	/**
	 * Create one Cortext field for a Notion property. Returns the field id,
	 * 0 for clean skips (title, unsupported type), or a WP_Error only on an
	 * actual save failure. The caller attaches the returned id to the
	 * collection schema.
	 *
	 * @param string $name Property display name.
	 * @param array  $prop Notion property schema.
	 * @return int|WP_Error Field id, 0 on skip, WP_Error on hard failure.
	 */
	private function create_field( string $name, array $prop ) {
		$notion_type = (string) ( $prop['type'] ?? '' );
		if ( '' === $notion_type || 'title' === $notion_type ) {
			return 0;
		}

		$cortext_type = $this->cortext_type_for( $notion_type );
		if ( null === $cortext_type ) {
			return 0;
		}

		$payload = array(
			'title'  => $name,
			'status' => 'private',
			'type'   => $cortext_type,
			'meta'   => array(
				self::META_FIELD_PROPERTY_ID => $this->decode_property_id( (string) ( $prop['id'] ?? '' ) ),
				self::META_FIELD_NOTION_TYPE => $notion_type,
			),
		);

		// Type-specific extras.
		if ( 'select' === $cortext_type ) {
			$source             = 'status' === $notion_type ? ( $prop['status'] ?? array() ) : ( $prop['select'] ?? array() );
			$payload['options'] = $this->map_options( (array) ( $source['options'] ?? array() ) );
		} elseif ( 'multiselect' === $cortext_type ) {
			$payload['options'] = $this->map_options( (array) ( $prop['multi_select']['options'] ?? array() ) );
		} elseif ( 'number' === $cortext_type ) {
			$format                   = (string) ( $prop['number']['format'] ?? 'number' );
			$payload['number_format'] = (string) wp_json_encode( array( 'format' => $format ) );
		}

		$field_id = Field::save( $payload );
		if ( $field_id instanceof WP_Error ) {
			return $field_id;
		}

		return (int) $field_id;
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
	private function build_field_map( int $collection_id ): array {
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
				'id'   => $field_id,
				'type' => $type,
			);
		}
		return $map;
	}

	/**
	 * Convert a Notion property payload to its Cortext-shaped value.
	 * Mirrors `cellValue` in `src/components/notionImport.js` so the
	 * server writes the same shapes the client renders.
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
				return $prop['date']['start'] ?? null;
			case 'checkbox':
				return ! empty( $prop['checkbox'] );
			case 'url':
				return $prop['url'] ?? null;
			case 'email':
				return $prop['email'] ?? null;
			case 'phone_number':
				return $prop['phone_number'] ?? null;
			case 'people':
				// Names only: people in Cortext aren't Notion users. Notion
				// leaves the name out of users it can't share.
				$names = array();
				foreach ( (array) ( $prop['people'] ?? array() ) as $person ) {
					if ( is_array( $person ) && '' !== (string) ( $person['name'] ?? '' ) ) {
						$names[] = (string) $person['name'];
					}
				}
				return implode( ', ', $names );
			case 'formula':
				$formula = $prop['formula'] ?? array();
				$inner   = (string) ( $formula['type'] ?? '' );
				if ( '' === $inner || ! array_key_exists( $inner, $formula ) ) {
					return null;
				}
				$value = $formula[ $inner ];
				if ( is_array( $value ) ) {
					return wp_json_encode( $value );
				}
				if ( is_bool( $value ) ) {
					return $value ? '1' : '0';
				}
				return null === $value ? null : (string) $value;
		}

		// Defensive default — should never hit for v1 mapped types but
		// keeps unmapped types from blowing up if mapping changes.
		unset( $cortext_type );
		return null;
	}

	// ---------------------------------------------------------------
	// Small string helpers
	// ---------------------------------------------------------------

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
	private function decode_property_id( string $id ): string {
		if ( '' === $id ) {
			return '';
		}
		$decoded = rawurldecode( $id );
		return false === $decoded ? $id : $decoded;
	}
}
