<?php
/**
 * Resolves property references in a row's text during public rendering.
 *
 * The editor saves each reference with a snapshot of the value, so the
 * public page reads the current value again: the property may have changed
 * outside the editor, and a rollup changes with other rows.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\PropertyText;

final class PropertyRenderer {

	public const ATTRIBUTE = 'data-crtxt-property';

	public function __construct( private PropertyText $property_text = new PropertyText() ) {}

	public function register(): void {
		add_filter( 'the_content', array( $this, 'refresh_properties' ), 12 );
	}

	public function refresh_properties( string $content ): string {
		if ( ! str_contains( $content, self::ATTRIBUTE ) ) {
			return $content;
		}

		// Outside a row, such as text pasted into a page, every reference
		// resolves empty rather than publishing its saved value.
		$row_id = (int) get_the_ID();

		// Property markup does not put `>` inside attribute values, so the
		// regex can stay narrow, like the mention renderer's.
		$pattern = '#<span\b(?=[^>]*\b' . self::ATTRIBUTE . '=(["\'])(?P<key>[\w-]+)\1)[^>]*>.*?</span>#is';
		$next    = preg_replace_callback(
			$pattern,
			fn( array $matches ): string => sprintf(
				'<span class="cortext-property" %1$s="%2$s">%3$s</span>',
				self::ATTRIBUTE,
				esc_attr( $matches['key'] ),
				esc_html( $this->property_text->for_row( $row_id, $matches['key'] ) )
			),
			$content
		);

		return is_string( $next ) ? $next : $content;
	}
}
