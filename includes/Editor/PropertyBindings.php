<?php
/**
 * The `cortext/property` block bindings source: fills a block attribute
 * with one of the row's properties, such as an image from a URL property.
 *
 * The editor registers the same source in `src/blocks/property-bindings.js`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Editor;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\PropertyText;
use Cortext\PostType\Document;
use WP_Block;
use WP_Post;

final class PropertyBindings {

	public const SOURCE = 'cortext/property';

	/**
	 * Attributes that take the stored value as is, since locale formatting
	 * would break a link.
	 */
	public const RAW_ATTRIBUTES = array( 'url', 'linkTarget', 'rel' );

	public function __construct( private PropertyText $property_text = new PropertyText() ) {}

	public function register(): void {
		add_action( 'init', array( $this, 'register_source' ) );
	}

	public function register_source(): void {
		register_block_bindings_source(
			self::SOURCE,
			array(
				'label'              => __( 'Document property', 'cortext' ),
				'uses_context'       => array( 'postId', 'postType' ),
				'get_value_callback' => array( $this, 'get_value' ),
			)
		);
	}

	/**
	 * Returns the property text for a bound attribute.
	 *
	 * @param array    $source_args    Binding args, `key` names the property.
	 * @param WP_Block $block_instance Block being rendered.
	 * @param string   $attribute_name Bound attribute.
	 * @return string|null Null leaves the attribute as saved.
	 */
	public function get_value( array $source_args, WP_Block $block_instance, string $attribute_name ): ?string {
		$key     = (string) ( $source_args['key'] ?? '' );
		$post_id = (int) ( $block_instance->context['postId'] ?? 0 );
		if ( '' === $key || $post_id < 1 || Document::POST_TYPE !== get_post_type( $post_id ) ) {
			return null;
		}
		if ( ! self::shows_to_reader( get_post( $post_id ), $key ) ) {
			return '';
		}
		$text = $this->property_text->for_row(
			$post_id,
			$key,
			in_array( $attribute_name, self::RAW_ATTRIBUTES, true )
		);

		// Rich text attributes read their value as HTML, so a value like
		// `Fix <input> focus` has to be escaped to show as written.
		$definition = $block_instance->block_type?->attributes[ $attribute_name ] ?? array();
		$source     = $definition['source'] ?? '';
		$is_rich    = 'rich-text' === ( $definition['type'] ?? '' ) || in_array( $source, array( 'html', 'rich-text' ), true );
		return $is_rich ? esc_html( $text ) : $text;
	}

	/**
	 * Whether whoever is reading may see a row's property in a bound block.
	 * The row's values already leave out what its page hides from a reader
	 * who can't edit it; the names of who created and last edited the row
	 * are left out here too, as the row's page leaves them out.
	 *
	 * @param WP_Post $row Row post.
	 * @param string  $key Field post ID, or one of `PropertyText::SYSTEM_KEYS`.
	 */
	private static function shows_to_reader( WP_Post $row, string $key ): bool {
		return ! in_array( $key, array( 'created_by', 'modified_by' ), true )
			|| ! Document::sends_only_shown_properties( $row, 'view' );
	}
}
