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

use Cortext\Relations;
use WP_Post;

/**
 * Public reads show formula values as of now, but don't write. A formula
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
