<?php
/**
 * Formula values calculated when read, without storing them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Formula;

// phpcs:disable Generic.Commenting.DocComment.MissingShort
// phpcs:disable Squiz.Commenting.FunctionComment.MissingParamTag,Squiz.Commenting.FunctionComment.ParamNameNoMatch

use Cortext\PostType\Document;
use Cortext\Relations;
use WP_Post;

/**
 * Public reads show formula values as of now, but don't write. Editor reads
 * do the same for someone who can't read a collection the formulas use, since
 * stored values may come from someone who can. A formula
 * that only reads its own document's properties is stored fresh whenever the
 * document changes, so only volatile ones (today's date, linked documents,
 * rollups, or another volatile formula) are calculated here. Keep one
 * instance per request: values are remembered for it, so a formula several
 * others read is calculated once.
 */
final class LiveValues {

	/**
	 * Values calculated so far, by "<document id>:<field id>".
	 *
	 * @var array<string,mixed>
	 */
	private array $values = array();

	/**
	 * Formulas being calculated, to stop formulas that read each other.
	 *
	 * @var array<string,true>
	 */
	private array $pending = array();

	/**
	 * Per field: whether it's a volatile formula.
	 *
	 * @var array<int,bool>
	 */
	private array $volatile = array();

	/**
	 * Per collection: whether the reader can list its documents.
	 *
	 * @var array<int,bool>
	 */
	private array $readable = array();

	/**
	 * @param bool $public_view Whether it's for a public read, which leaves
	 *                          out draft and archived documents.
	 */
	public function __construct( public readonly bool $public_view = true ) {}

	/**
	 * Values for an editor read of these fields, or null when the reader can
	 * read every collection their formulas use, so the stored ones are theirs.
	 *
	 * @param int[] $field_ids
	 */
	public static function for_editor( array $field_ids ): ?self {
		$caps = get_post_type_object( Document::POST_TYPE )->cap;
		// Who can read anyone's private documents and drafts can read every
		// collection, so there's nothing to look up.
		if ( current_user_can( $caps->read_private_posts ) && current_user_can( $caps->edit_others_posts ) ) {
			return null;
		}

		$seen = array();
		foreach ( $field_ids as $field_id ) {
			$type = (string) get_post_meta( (int) $field_id, 'type', true );
			if ( in_array( $type, array( 'formula', 'rollup' ), true ) && self::reads_hidden_collection( (int) $field_id, $seen ) ) {
				return new self( false );
			}
		}
		return null;
	}

	/**
	 * Whether a property, or one it reads, comes from a collection the
	 * current user can't read.
	 *
	 * @param int   $field_id Property ID.
	 * @param array $seen     Properties already checked, by ID.
	 */
	private static function reads_hidden_collection( int $field_id, array &$seen ): bool {
		if ( isset( $seen[ $field_id ] ) ) {
			return false;
		}
		$seen[ $field_id ] = true;
		if ( Relations::reads_hidden_collection( $field_id ) ) {
			return true;
		}
		$read_ids = match ( (string) get_post_meta( $field_id, 'type', true ) ) {
			'formula' => self::is_volatile( $field_id ) ? array_column( Compiler::stored_refs( $field_id ), 'id' ) : array(),
			'rollup' => array( get_post_meta( $field_id, 'rollup_target_field_id', true ) ),
			default => array(),
		};
		foreach ( $read_ids as $read_id ) {
			if ( self::reads_hidden_collection( (int) $read_id, $seen ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * A document's value for a formula, as it would be stored now.
	 */
	public function value( WP_Post $document, int $field_id ): mixed {
		$this->volatile[ $field_id ] ??= self::is_volatile( $field_id );
		if ( ! $this->volatile[ $field_id ] ) {
			return get_post_meta( $document->ID, "field-{$field_id}", true );
		}

		$key = "{$document->ID}:{$field_id}";
		if ( array_key_exists( $key, $this->values ) ) {
			return $this->values[ $key ];
		}
		// Formulas that read each other through relations: the one that
		// comes back around reads as empty. Its stored value was calculated
		// for someone else, who may have read more.
		if ( isset( $this->pending[ $key ] ) ) {
			return null;
		}

		$this->pending[ $key ] = true;
		$value                 = Materializer::formula_value( $document, $field_id, $this );
		unset( $this->pending[ $key ] );

		$this->values[ $key ] = $value;
		return $value;
	}

	/**
	 * Whether the reader can list the documents of the collection a relation
	 * links to, the rule the relation column follows.
	 */
	public function can_read_target( int $relation_field_id ): bool {
		$collection_id = (int) get_post_meta( $relation_field_id, 'related_collection_id', true );
		if ( ! isset( $this->readable[ $collection_id ] ) ) {
			$this->readable[ $collection_id ] = $collection_id > 0 && Relations::can_read_collection( $collection_id );
		}
		return $this->readable[ $collection_id ];
	}

	public static function is_volatile( int $field_id ): bool {
		return 'formula' === (string) get_post_meta( $field_id, 'type', true )
			&& '1' === (string) get_post_meta( $field_id, 'formula_is_volatile', true );
	}
}
