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
	 * A document's value for a formula, as it would be stored now.
	 */
	public function value( WP_Post $document, int $field_id ): mixed {
		if ( ! self::is_volatile( $field_id ) ) {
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

	public static function is_volatile( int $field_id ): bool {
		return 'formula' === (string) get_post_meta( $field_id, 'type', true )
			&& '1' === (string) get_post_meta( $field_id, 'formula_is_volatile', true );
	}
}
