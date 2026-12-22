<?php
/**
 * Copies a post type with Secure Custom Fields into a Cortext collection.
 *
 * The post type becomes a collection, its fields and taxonomies become
 * properties, and each post a row with the post's content as its body.
 * SCF stays the source: importing again updates the rows in place and
 * takes out the rows whose post is gone, to Trash or, when a row lives on
 * in another collection, only out of this one. The source posts are never
 * written.
 *
 * Every collection, property and row carries the SCF post type, field key
 * or post ID it came from, so an import finds what an earlier one made.
 * Which rows each run saw is kept in the shared `RunLedger`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\SCF;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Editor\DocumentPropertiesBlock;
use Cortext\FieldValues\FieldValueStore;
use Cortext\FieldValues\PlaceValue;
use Cortext\Import\Origin;
use Cortext\Import\Report;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Sync\RunLedger;
use WP_Error;
use WP_Post;
use WP_REST_Request;

final class Importer {

	/** Source name for `Origin`. */
	public const SOURCE = 'scf';

	/**
	 * What the `Origin` id of each kind of item starts with: the post type
	 * for a collection, the field key or taxonomy for a property, and the
	 * post ID for a row.
	 */
	public const POST_TYPE_ID_PREFIX = 'post_type:';
	public const FIELD_ID_PREFIX     = 'field:';
	public const TAXONOMY_KEY_PREFIX = 'taxonomy:';
	public const POST_ID_PREFIX      = 'post:';

	/** Hash of what the last import wrote on a row. */
	public const META_ROW_HASH = '_cortext_source_row_hash';

	/** Statuses of the posts that come in. */
	public const POST_STATUSES = array( 'publish', 'future', 'draft', 'pending', 'private' );

	/**
	 * Cortext type for each SCF field type that comes across as a value.
	 * Select fields are `select` or `multiselect` depending on `multiple`.
	 */
	private const TYPES = array(
		'text'             => 'text',
		'textarea'         => 'text',
		'wysiwyg'          => 'text',
		'time_picker'      => 'text',
		'color_picker'     => 'text',
		'user'             => 'text',
		'number'           => 'number',
		'range'            => 'number',
		'email'            => 'email',
		'url'              => 'url',
		'oembed'           => 'url',
		'link'             => 'url',
		'select'           => 'select',
		'radio'            => 'select',
		'button_group'     => 'select',
		'checkbox'         => 'multiselect',
		'taxonomy'         => 'multiselect',
		'true_false'       => 'checkbox',
		'date_picker'      => 'date',
		'date_time_picker' => 'datetime',
		'image'            => 'files',
		'file'             => 'files',
		'gallery'          => 'files',
		'google_map'       => PlaceValue::TYPE,
	);

	/** SCF field types that become relations. */
	public const RELATION_TYPES = array( 'post_object', 'relationship' );

	/**
	 * SCF field types that only shape the edit screen or hold secrets, left
	 * out without a word.
	 */
	private const SILENT_TYPES = array( 'message', 'tab', 'accordion', 'separator', 'password', 'icon_picker', 'output' );

	public function __construct( private Source $source ) {}

	// -----------------------------------------------------------------
	// Discovery
	// -----------------------------------------------------------------

	/**
	 * Post types with SCF fields, with how many posts each would bring and
	 * the collection an earlier import made of it.
	 *
	 * @return array<int,array{post_type:string,label:string,count:int,document_id:int}>
	 */
	public function importable_post_types(): array {
		$types = array();
		foreach ( get_post_types( array( 'show_ui' => true ), 'objects' ) as $type ) {
			if ( in_array( $type->name, array( Document::POST_TYPE, Field::POST_TYPE, 'attachment', 'wp_block', 'wp_navigation' ), true ) ) {
				continue;
			}
			if ( array() === $this->source->fields( $type->name ) ) {
				continue;
			}
			$types[] = array(
				'post_type'   => $type->name,
				'label'       => (string) $type->label,
				'count'       => $this->source_post_count( $type->name ),
				'document_id' => $this->find_collection( $type->name ),
			);
		}
		return $types;
	}

	/**
	 * How many posts of a post type come in.
	 *
	 * @param string $post_type Post type.
	 */
	public function source_post_count( string $post_type ): int {
		$query = new \WP_Query(
			array(
				'post_type'      => $post_type,
				'post_status'    => self::POST_STATUSES,
				'fields'         => 'ids',
				'posts_per_page' => 1,
			)
		);
		return (int) $query->found_posts;
	}

	/**
	 * IDs of the next posts of a post type that come in, oldest first.
	 *
	 * @param string $post_type Post type.
	 * @param int    $after     Last post ID already read.
	 * @param int    $limit     How many to read.
	 * @return int[]
	 */
	public function source_post_ids( string $post_type, int $after, int $limit ): array {
		// WP_Query has no "ID greater than", so it goes in the SQL.
		$after_id = static function ( string $where, \WP_Query $query ): string {
			global $wpdb;
			$after = (int) $query->get( 'cortext_id_after' );
			return $after > 0 ? $where . $wpdb->prepare( " AND {$wpdb->posts}.ID > %d", $after ) : $where;
		};
		add_filter( 'posts_where', $after_id, 10, 2 );
		try {
			return array_map(
				'intval',
				get_posts(
					array(
						'post_type'        => $post_type,
						'post_status'      => self::POST_STATUSES,
						'fields'           => 'ids',
						'posts_per_page'   => $limit,
						'orderby'          => 'ID',
						'order'            => 'ASC',
						'no_found_rows'    => true,
						'suppress_filters' => false,
						'cortext_id_after' => $after,
					)
				)
			);
		} finally {
			remove_filter( 'posts_where', $after_id, 10 );
		}
	}

	/**
	 * The fields of a post type, with the subfields of a group in its
	 * place, named "Group / Subfield". Each keeps SCF's definition, with the
	 * name its value is stored under and the label it comes in with.
	 *
	 * @param string $post_type Post type.
	 * @return array[]
	 */
	public function fields_for( string $post_type ): array {
		$flat = array();
		foreach ( $this->source->fields( $post_type ) as $field ) {
			if ( 'group' !== ( $field['type'] ?? '' ) ) {
				$flat[] = $field;
				continue;
			}
			foreach ( (array) ( $field['sub_fields'] ?? array() ) as $sub ) {
				if ( ! is_array( $sub ) ) {
					continue;
				}
				// SCF stores a group's subfield as `<group>_<subfield>`.
				$sub['name']  = $field['name'] . '_' . $sub['name'];
				$sub['label'] = $field['label'] . ' / ' . $sub['label'];
				$flat[]       = $sub;
			}
		}
		return $flat;
	}

	/**
	 * Cortext type of an SCF field, or null when it doesn't come in as a
	 * value.
	 *
	 * @param array $field SCF field.
	 */
	public static function cortext_type_for( array $field ): ?string {
		$type = (string) ( $field['type'] ?? '' );
		if ( 'select' === $type && ! empty( $field['multiple'] ) ) {
			return 'multiselect';
		}
		return self::TYPES[ $type ] ?? null;
	}

	/**
	 * The collection an earlier import made of a post type, or 0. One in
	 * Trash doesn't count, so importing again starts over.
	 *
	 * @param string $post_type Post type.
	 */
	public function find_collection( string $post_type ): int {
		return Origin::find_document( self::SOURCE, self::POST_TYPE_ID_PREFIX . $post_type );
	}

	// -----------------------------------------------------------------
	// Collection and properties
	// -----------------------------------------------------------------

	/**
	 * Makes the collection of a post type, or brings an earlier one up to
	 * date: properties for fields and taxonomies added in SCF since come in
	 * too. Relations come in apart, with `create_relations()`, once every
	 * collection of the import exists.
	 *
	 * @param string $post_type Post type.
	 * @param string $label     Name of the post type.
	 * @param Report $report    Collects the fields that can't come in.
	 * @return int|WP_Error Collection ID.
	 */
	public function prepare_collection( string $post_type, string $label, Report $report ): int|WP_Error {
		$documents     = new Documents();
		$collection_id = $this->find_collection( $post_type );
		if ( 0 === $collection_id ) {
			$singular      = (string) ( get_post_type_object( $post_type )->labels->singular_name ?? '' );
			$collection_id = $documents->save(
				array(
					'title'  => wp_slash( $label ),
					'status' => 'private',
					'meta'   => Origin::meta( self::SOURCE, self::POST_TYPE_ID_PREFIX . $post_type ) + array(
						Document::SINGULAR_NAME_META => $singular,
					),
				)
			);
			if ( $collection_id instanceof WP_Error ) {
				return $collection_id;
			}
		}

		$field_ids = Document::collection_field_ids( $collection_id );
		$existing  = $this->field_map( $collection_id );

		foreach ( $this->fields_for( $post_type ) as $field ) {
			$key  = (string) ( $field['key'] ?? '' );
			$type = (string) ( $field['type'] ?? '' );
			if ( in_array( $type, self::RELATION_TYPES, true ) || in_array( $type, self::SILENT_TYPES, true ) ) {
				continue;
			}
			$cortext_type = self::cortext_type_for( $field );
			if ( null === $cortext_type ) {
				$report->add( Report::UNSUPPORTED_PROPERTY, $type, $collection_id, 1, (string) ( $field['label'] ?? '' ) );
				continue;
			}
			if ( isset( $existing[ $key ] ) ) {
				continue;
			}
			$payload = array(
				'title'       => (string) ( $field['label'] ?? $field['name'] ?? '' ),
				'type'        => $cortext_type,
				'description' => (string) ( $field['instructions'] ?? '' ),
				'meta'        => Origin::meta( self::SOURCE, self::FIELD_ID_PREFIX . $key ),
			);
			if ( in_array( $cortext_type, array( 'select', 'multiselect' ), true ) && 'taxonomy' !== $type ) {
				$payload['options'] = self::options( array_values( (array) ( $field['choices'] ?? array() ) ) );
			}
			$field_id = Field::save( $payload );
			if ( $field_id instanceof WP_Error ) {
				return $field_id;
			}
			$field_ids[] = $field_id;
		}

		foreach ( $this->source->taxonomies( $post_type ) as $taxonomy => $taxonomy_label ) {
			$key = self::TAXONOMY_KEY_PREFIX . $taxonomy;
			if ( isset( $existing[ $key ] ) ) {
				continue;
			}
			$field_id = Field::save(
				array(
					'title'   => $taxonomy_label,
					'type'    => 'multiselect',
					'options' => self::options( $this->source->terms( $taxonomy ) ),
					'meta'    => Origin::meta( self::SOURCE, $key ),
				)
			);
			if ( $field_id instanceof WP_Error ) {
				return $field_id;
			}
			$field_ids[] = $field_id;
		}

		// Passing `fields` makes the document a collection, or adds the new
		// properties to one.
		$saved = $documents->save(
			array(
				'id'     => $collection_id,
				'fields' => $field_ids,
			)
		);
		return $saved instanceof WP_Error ? $saved : (int) $collection_id;
	}

	/**
	 * Option records for a list of names.
	 *
	 * @param string[] $names Option names.
	 * @return array[]
	 */
	private static function options( array $names ): array {
		$options = array();
		foreach ( $names as $name ) {
			$name = (string) $name;
			if ( '' !== $name ) {
				$options[] = array(
					'value' => $name,
					'label' => $name,
				);
			}
		}
		return $options;
	}

	/**
	 * Creates a relation pair for every post_object and relationship field
	 * that points at a single post type imported in the same run. A two-way
	 * SCF relationship pairs with its field on the other side. A field
	 * group shown on several post types gives each of their collections a
	 * property of its own. Anything else goes to the report.
	 *
	 * @param array<string,int> $collections Collection IDs by post type.
	 * @param Report            $report      Collects the relations that
	 *                                       can't come in.
	 * @return true|WP_Error
	 */
	public function create_relations( array $collections, Report $report ): bool|WP_Error {
		// What's in place already, by collection and field key.
		$made = array();
		foreach ( $collections as $collection_id ) {
			$made[ $collection_id ] = $this->field_map( $collection_id );
		}

		foreach ( $collections as $post_type => $collection_id ) {
			foreach ( $this->fields_for( $post_type ) as $field ) {
				$type = (string) ( $field['type'] ?? '' );
				$key  = (string) ( $field['key'] ?? '' );
				if ( ! in_array( $type, self::RELATION_TYPES, true ) || isset( $made[ $collection_id ][ $key ] ) ) {
					continue;
				}
				$targets = array_values( array_filter( (array) ( $field['post_type'] ?? array() ) ) );
				if ( 1 !== count( $targets ) ) {
					$report->add( Report::PROPERTY_NOT_IMPORTED, $type, $collection_id, 1, (string) ( $field['label'] ?? '' ), 'relation_target_unsupported' );
					continue;
				}
				$target = (string) $targets[0];
				if ( ! isset( $collections[ $target ] ) ) {
					$report->add(
						Report::PROPERTY_NOT_IMPORTED,
						$type,
						$collection_id,
						1,
						(string) ( $field['label'] ?? '' ),
						'relation_target_not_imported',
						(string) ( get_post_type_object( $target )->label ?? $target )
					);
					continue;
				}

				$reverse = $this->reverse_field( $field, $target );
				// The other side pairs with one property only: a second
				// collection sharing the field gets a reverse of its own.
				if ( null !== $reverse && isset( $made[ $collections[ $target ] ][ (string) $reverse['key'] ] ) ) {
					$reverse = null;
				}
				$request = new WP_REST_Request( 'POST', "/cortext/v1/collections/{$collection_id}/fields" );
				$request->set_body_params(
					array(
						'title'                 => (string) ( $field['label'] ?? '' ),
						'type'                  => 'relation',
						'related_collection_id' => $collections[ $target ],
						'relation_multiple'     => self::relation_is_multiple( $field ),
						'reverse_title'         => null === $reverse ? (string) get_post_field( 'post_title', $collection_id ) : (string) ( $reverse['label'] ?? '' ),
						'reverse_multiple'      => null === $reverse || self::relation_is_multiple( $reverse ),
					)
				);
				$response = rest_do_request( $request );
				if ( $response->is_error() ) {
					return $response->as_error();
				}
				$field_id = (int) ( $response->get_data()['id'] ?? 0 );
				Origin::record( $field_id, self::SOURCE, self::FIELD_ID_PREFIX . $key );
				$made[ $collection_id ][ $key ] = $field_id;
				if ( null !== $reverse ) {
					$reverse_id = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
					Origin::record( $reverse_id, self::SOURCE, self::FIELD_ID_PREFIX . $reverse['key'] );
					$made[ $collections[ $target ] ][ (string) $reverse['key'] ] = $reverse_id;
				}
			}
		}
		return true;
	}

	/**
	 * The field on the target post type a two-way SCF relationship keeps in
	 * step with, or null.
	 *
	 * @param array  $field  SCF relation field.
	 * @param string $target Target post type.
	 */
	private function reverse_field( array $field, string $target ): ?array {
		if ( empty( $field['bidirectional'] ) ) {
			return null;
		}
		$keys = (array) ( $field['bidirectional_target'] ?? array() );
		foreach ( $this->fields_for( $target ) as $candidate ) {
			if ( in_array( $candidate['key'] ?? '', $keys, true ) && in_array( $candidate['type'] ?? '', self::RELATION_TYPES, true ) ) {
				return $candidate;
			}
		}
		return null;
	}

	/**
	 * Whether an SCF relation field holds several posts.
	 *
	 * @param array $field SCF relation field.
	 */
	private static function relation_is_multiple( array $field ): bool {
		if ( 'post_object' === ( $field['type'] ?? '' ) ) {
			return ! empty( $field['multiple'] );
		}
		return 1 !== (int) ( $field['max'] ?? 0 );
	}

	/**
	 * The collection's properties that came from SCF, by field key.
	 *
	 * @param int $collection_id Collection ID.
	 * @return array<string,int>
	 */
	public function field_map( int $collection_id ): array {
		$map = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			$id = Origin::id_in( (int) $field_id, self::SOURCE );
			if ( '' !== $id ) {
				$map[ self::without_prefix( $id, self::FIELD_ID_PREFIX ) ] = (int) $field_id;
			}
		}
		return $map;
	}

	// -----------------------------------------------------------------
	// Rows
	// -----------------------------------------------------------------

	/**
	 * Writes a batch of posts as rows of the collection: new posts become
	 * rows, rows of posts that changed since the last import are written
	 * again, and every row is marked as seen by the run.
	 *
	 * @param int      $collection_id Collection ID.
	 * @param string   $post_type     Post type.
	 * @param int[]    $post_ids      Posts of the batch.
	 * @param string   $run_id        Id of the run.
	 * @param Report   $report        Collects the rows that fail to save.
	 * @param string[] $together    Post types imported in the same run.
	 * @return array{created:int,updated:int,links:array[]} Rows made and
	 *         changed, and the links to write once every row exists, as
	 *         `{ row_id, field_id, post_ids }`.
	 */
	public function import_rows( int $collection_id, string $post_type, array $post_ids, string $run_id, Report $report, array $together = array() ): array {
		$result    = array(
			'created' => 0,
			'updated' => 0,
			'links'   => array(),
		);
		$documents = new Documents();
		$store     = new FieldValueStore();
		$map       = $this->field_map( $collection_id );
		$fields    = $this->fields_for( $post_type );
		$existing  = $this->rows_by_post_id( $collection_id, $post_ids );
		// The batch's posts, meta and terms in one go rather than per post.
		_prime_post_caches( $post_ids, true, true );

		foreach ( $post_ids as $post_id ) {
			$post = get_post( $post_id );
			if ( ! $post instanceof WP_Post ) {
				continue;
			}
			$row_id = $existing[ $post_id ] ?? 0;
			if ( $row_id > 0 && ( ! Documents::is_live_status( (string) get_post_status( $row_id ) ) || DocumentFreeze::is_frozen( $row_id ) ) ) {
				continue;
			}

			// Values by property, with what they take apart: a place's
			// coordinates and a relation's posts.
			$values = array();
			$coords = array();
			$links  = array();
			foreach ( $fields as $field ) {
				$field_id = $map[ (string) ( $field['key'] ?? '' ) ] ?? 0;
				if ( 0 === $field_id ) {
					continue;
				}
				$raw = $this->source->value( (string) $field['name'], $post_id );
				if ( in_array( $field['type'], self::RELATION_TYPES, true ) ) {
					$links[ $field_id ] = array_values( array_filter( array_map( 'intval', ( is_array( $raw ) || is_numeric( $raw ) ? (array) $raw : array() ) ) ) );
					continue;
				}
				$values[ $field_id ] = $this->cell_value( $field, $raw );
				if ( 'google_map' === $field['type'] ) {
					$coords[ $field_id ] = is_array( $raw ) ? PlaceValue::format_coords( $raw['lat'] ?? null, $raw['lng'] ?? null ) : '';
				}
			}
			foreach ( $this->source->taxonomies( $post_type ) as $taxonomy => $label ) {
				$field_id = $map[ self::TAXONOMY_KEY_PREFIX . $taxonomy ] ?? 0;
				if ( $field_id > 0 ) {
					$values[ $field_id ] = $this->source->post_terms( $post_id, $taxonomy );
				}
			}

			$thumbnail = (int) get_post_thumbnail_id( $post );
			$hash      = md5( (string) wp_json_encode( array( $post->post_title, $post->post_content, $post->post_author, self::row_status( $post ), $thumbnail, $values, $coords ) ) );

			if ( 0 === $row_id ) {
				$row_id = $documents->save(
					array(
						'title'    => wp_slash( $post->post_title ),
						'status'   => self::row_status( $post ),
						'trait'    => $collection_id,
						'author'   => (int) $post->post_author,
						'date_gmt' => self::date_gmt( $post ),
						'content'  => wp_slash( DocumentIdentity::with_identity_blocks( $post->post_content, false, $thumbnail > 0 ) ),
						'meta'     => Origin::meta( self::SOURCE, self::POST_ID_PREFIX . $post_id ) + array(
							RunLedger::META_EDITED_TIME => self::rfc3339( $post->post_modified_gmt ),
						),
					)
				);
				if ( $row_id instanceof WP_Error ) {
					$report->add( Report::SAVE_FAILED, 'document', $collection_id, 1, $post->post_title, Report::CAUSE_SAVE_ERROR, $row_id->get_error_message() );
					continue;
				}
				++$result['created'];
				$changed = true;
			} else {
				$changed = get_post_meta( $row_id, self::META_ROW_HASH, true ) !== $hash;
				if ( $changed ) {
					update_post_meta( $row_id, RunLedger::META_EDITED_TIME, self::rfc3339( $post->post_modified_gmt ) );
					$content = DocumentPropertiesBlock::header_blocks( (string) get_post_field( 'post_content', $row_id ) ) . $post->post_content;
					$saved   = $documents->save(
						array(
							'id'      => $row_id,
							'title'   => wp_slash( $post->post_title ),
							'status'  => self::row_status( $post ),
							'author'  => (int) $post->post_author,
							'content' => wp_slash( DocumentIdentity::with_identity_blocks( $content, false, $thumbnail > 0 ) ),
						)
					);
					if ( $saved instanceof WP_Error ) {
						$report->add( Report::SAVE_FAILED, 'document', $collection_id, 1, $post->post_title, Report::CAUSE_SAVE_ERROR, $saved->get_error_message() );
						$changed = false;
					} else {
						++$result['updated'];
					}
				}
			}
			$row_id = (int) $row_id;

			if ( $changed ) {
				foreach ( $values as $field_id => $value ) {
					$store->write_value( $row_id, $field_id, (string) get_post_meta( $field_id, 'type', true ), $value, $collection_id );
				}
				foreach ( $coords as $field_id => $value ) {
					if ( '' === $value ) {
						delete_post_meta( $row_id, PlaceValue::coords_key( $field_id ) );
					} else {
						update_post_meta( $row_id, PlaceValue::coords_key( $field_id ), $value );
					}
				}
				if ( $thumbnail > 0 ) {
					update_post_meta( $row_id, '_thumbnail_id', $thumbnail );
				} else {
					delete_post_meta( $row_id, '_thumbnail_id' );
				}
				update_post_meta( $row_id, self::META_ROW_HASH, $hash );
			}

			$this->ledger()->mark_seen( $row_id, $run_id, $collection_id );
			foreach ( $links as $field_id => $linked ) {
				if ( self::writes_relation( $field_id, $together ) ) {
					$result['links'][] = array(
						'row_id'   => $row_id,
						'field_id' => $field_id,
						'post_ids' => $linked,
					);
				}
			}
		}

		return $result;
	}

	/**
	 * Cortext value of an SCF field's raw value.
	 *
	 * @param array $field SCF field.
	 * @param mixed $raw   Value as SCF stores it.
	 * @return mixed
	 */
	public function cell_value( array $field, mixed $raw ): mixed {
		if ( null === $raw || false === $raw || '' === $raw ) {
			return in_array( self::cortext_type_for( $field ), array( 'multiselect', 'files' ), true ) ? array() : null;
		}
		switch ( $field['type'] ) {
			case 'wysiwyg':
				return trim( wp_strip_all_tags( (string) $raw ) );
			case 'number':
			case 'range':
				return is_numeric( $raw ) ? (float) $raw : null;
			case 'link':
				return is_array( $raw ) ? (string) ( $raw['url'] ?? '' ) : (string) $raw;
			case 'select':
			case 'radio':
			case 'button_group':
			case 'checkbox':
				$choices = (array) ( $field['choices'] ?? array() );
				$labels  = array_map( static fn( $value ): string => (string) ( $choices[ $value ] ?? $value ), (array) $raw );
				return 'multiselect' === self::cortext_type_for( $field ) ? $labels : ( $labels[0] ?? null );
			case 'taxonomy':
				return $this->source->term_names( array_map( 'intval', (array) $raw ) );
			case 'true_false':
				return (bool) $raw;
			case 'date_picker':
				// Stored as `Ymd`.
				return preg_match( '/^(\d{4})(\d{2})(\d{2})$/', (string) $raw, $parts ) ? "{$parts[1]}-{$parts[2]}-{$parts[3]}" : (string) $raw;
			case 'date_time_picker':
				// Stored as `Y-m-d H:i:s` on the site's clock, which the
				// datetime value reads as such and keeps in UTC.
				return (string) $raw;
			case 'image':
			case 'file':
			case 'gallery':
				return array_values(
					array_filter(
						array_map( 'intval', (array) $raw ),
						static fn( int $id ): bool => 'attachment' === get_post_type( $id )
					)
				);
			case 'google_map':
				// The coordinates are read apart.
				return is_array( $raw ) ? (string) ( $raw['address'] ?? '' ) : (string) $raw;
			case 'user':
				$names = array();
				foreach ( (array) $raw as $user_id ) {
					$user = get_userdata( (int) $user_id );
					if ( $user ) {
						$names[] = $user->display_name;
					}
				}
				return implode( ', ', $names );
		}
		return is_scalar( $raw ) ? (string) $raw : null;
	}

	/**
	 * Writes a row's links to the rows of the posts it points at, replacing
	 * the ones it had. Posts that aren't rows of the target collection are
	 * left out.
	 *
	 * @param int   $row_id   Row ID.
	 * @param int   $field_id Relation property ID.
	 * @param int[] $post_ids Linked posts, in order.
	 * @return bool|WP_Error Whether the links changed.
	 */
	public function import_relation( int $row_id, int $field_id, array $post_ids ): bool|WP_Error {
		$rows    = $this->rows_by_post_id( (int) get_post_meta( $field_id, 'related_collection_id', true ), $post_ids );
		$ordered = array();
		foreach ( $post_ids as $post_id ) {
			if ( isset( $rows[ $post_id ] ) && 'trash' !== get_post_status( $rows[ $post_id ] ) ) {
				$ordered[] = $rows[ $post_id ];
			}
		}
		if ( Relations::relation_values( $row_id, $field_id ) === Relations::normalize_row_ids( $ordered, Relations::relation_is_multiple( $field_id ) ) ) {
			return false;
		}
		$synced = Relations::sync_relation_value( $row_id, $field_id, $ordered );
		return $synced instanceof WP_Error ? $synced : true;
	}

	/**
	 * Takes out the rows this collection imported that run `$run_id`
	 * didn't see, because their post is gone (see
	 * `RunLedger::retire_missing_rows`). Call it only after the run went
	 * through every post.
	 *
	 * @param int    $collection_id Collection ID.
	 * @param string $run_id        Id of the run.
	 * @return array{trashed:int,left:int}
	 */
	public function retire_missing_rows( int $collection_id, string $run_id ): array {
		return $this->ledger()->retire_missing_rows( $collection_id, $run_id );
	}

	/**
	 * Keeps the records of which rows each run saw, by their `Origin` id.
	 */
	public function ledger(): RunLedger {
		return new RunLedger( Origin::META_ID );
	}

	/**
	 * Rows of the collection by the post they came from.
	 *
	 * @param int   $collection_id Collection ID.
	 * @param int[] $post_ids      Source post IDs.
	 * @return array<int,int>
	 */
	private function rows_by_post_id( int $collection_id, array $post_ids ): array {
		if ( $collection_id < 1 ) {
			return array();
		}
		$ids  = array_map( static fn( $post_id ): string => self::POST_ID_PREFIX . $post_id, $post_ids );
		$rows = array();
		foreach ( $this->ledger()->rows_by_source_id( $collection_id, $ids ) as $id => $row_id ) {
			$rows[ (int) self::without_prefix( (string) $id, self::POST_ID_PREFIX ) ] = $row_id;
		}
		return $rows;
	}

	/**
	 * Whether rows write their links through this relation property. When
	 * both sides of a pair came from SCF and import together, only the side
	 * made first writes, and the other fills in from it. A side imported
	 * without the other writes its own.
	 *
	 * @param int      $field_id Relation property ID.
	 * @param string[] $together Post types imported in the same run.
	 */
	private static function writes_relation( int $field_id, array $together ): bool {
		$reverse_id = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
		if ( '' === Origin::id_in( $reverse_id, self::SOURCE ) ) {
			return true;
		}
		$target = self::without_prefix( Origin::id_in( (int) get_post_meta( $field_id, 'related_collection_id', true ), self::SOURCE ), self::POST_TYPE_ID_PREFIX );
		return ! in_array( $target, $together, true ) || $reverse_id > $field_id;
	}

	/**
	 * An `Origin` id without the prefix of its kind.
	 *
	 * @param string $id     `Origin` id.
	 * @param string $prefix Prefix of its kind.
	 */
	private static function without_prefix( string $id, string $prefix ): string {
		return str_starts_with( $id, $prefix ) ? substr( $id, strlen( $prefix ) ) : $id;
	}

	/**
	 * Status of a post's row. Rows of a published collection show on the site
	 * whether private or published, so a post that is live in WordPress comes
	 * in private like any row, and one that isn't yet (draft, pending,
	 * scheduled) comes in as a draft, which the site leaves out.
	 *
	 * @param WP_Post $post Source post.
	 */
	private static function row_status( WP_Post $post ): string {
		return in_array( $post->post_status, array( 'publish', 'private' ), true ) ? 'private' : 'draft';
	}

	/**
	 * Creation date of a post in UTC. WordPress leaves a draft's GMT date
	 * empty until it is published, so that one comes from its local date.
	 *
	 * @param WP_Post $post Source post.
	 */
	private static function date_gmt( WP_Post $post ): string {
		return '0000-00-00 00:00:00' === $post->post_date_gmt ? get_gmt_from_date( $post->post_date ) : $post->post_date_gmt;
	}

	/**
	 * RFC 3339 form of a GMT MySQL date, as the shared edit time meta holds
	 * it.
	 *
	 * @param string $gmt `Y-m-d H:i:s` in UTC.
	 */
	private static function rfc3339( string $gmt ): string {
		return '0000-00-00 00:00:00' === $gmt || '' === $gmt ? '' : str_replace( ' ', 'T', $gmt ) . 'Z';
	}
}
