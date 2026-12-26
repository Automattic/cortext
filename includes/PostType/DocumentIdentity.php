<?php
/**
 * Per-document icon (emoji, uploaded image, library glyph or SVG drawing)
 * for any post type that opts into the `cortext-document` capability, plus
 * the server-seeded header blocks: every document is created with the
 * locked title and properties blocks.
 *
 * `Document::register_post_type()` calls `register_for_post_type()` right after
 * `register_post_type()` so the `crtxt_document` type opts in. The helper stays
 * post-type-agnostic so any type that opts into the `cortext-document`
 * capability gets the icon.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Editor\DocumentCoverBlock;
use Cortext\Editor\DocumentIconBlock;
use Cortext\Editor\DocumentPropertiesBlock;

final class DocumentIdentity {

	/**
	 * Lock shared by the header blocks so they cannot be moved or removed.
	 */
	private const HEADER_LOCK = array(
		'move'   => true,
		'remove' => true,
	);

	/**
	 * Stored as a JSON string. Four shapes:
	 *   - emoji: {"type":"emoji","value":"📘"}
	 *   - image: {"type":"image","id":123}
	 *   - wp: {"type":"wp","name":"home","color":"blue"}
	 *   - svg: {"type":"svg","viewBox":"0 0 20 20","paths":[{"d":"…"}],"color":"blue"},
	 *     see `SvgIcon`
	 * Empty string means no icon (each surface picks its own fallback).
	 *
	 * Single key keeps the registration simple and lets the React shell
	 * branch on `type` at the read site rather than juggling two parallel
	 * meta fields.
	 */
	public const META_KEY = 'cortext_document_icon';

	/**
	 * Named colors a library glyph or an SVG drawing can take, the palette
	 * the React picker exposes (`src/components/iconColors.js`), with the
	 * CSS each one paints. No color means the text color.
	 */
	public const ICON_COLORS = array(
		'gray'   => '#9ca3af',
		'brown'  => '#92400e',
		'orange' => '#f97316',
		'yellow' => '#eab308',
		'green'  => '#22c55e',
		'blue'   => '#3b82f6',
		'purple' => '#a855f7',
		'pink'   => '#ec4899',
		'red'    => '#ef4444',
	);

	public function register(): void {
		// Add the locked title and properties blocks on create so the first
		// editor render already has them. Every document carries the
		// properties block, so joining or leaving a collection never has to
		// rewrite the content; outside a collection it renders nothing.
		add_filter( 'wp_insert_post_data', array( $this, 'prepend_header_blocks' ), 10, 2 );
		add_filter( 'wp_post_revision_meta_keys', array( $this, 'revision_meta_keys' ), 10, 2 );
		add_action( 'rest_api_init', array( $this, 'register_revision_rest_fields' ) );
	}

	/**
	 * Opts a post type into the `cortext-document` capability and registers the
	 * document icon meta on it. `Document::register_post_type()` calls this
	 * right after `register_post_type()`; external callers should leave it
	 * alone.
	 *
	 * @param string $post_type Post type slug.
	 */
	public static function register_for_post_type( string $post_type ): void {
		add_post_type_support( $post_type, 'cortext-document' );
		register_post_meta(
			$post_type,
			self::META_KEY,
			array(
				'type'              => 'string',
				'single'            => true,
				'default'           => '',
				'show_in_rest'      => true,
				'revisions_enabled' => true,
				'auth_callback'     => static function () {
					return current_user_can( Document::CAPABILITY );
				},
				'sanitize_callback' => array( self::class, 'sanitize' ),
			)
		);
	}

	/**
	 * The uploaded image an icon shows, or 0 for the other kinds.
	 *
	 * @param string $icon Stored icon, as JSON.
	 */
	private static function icon_image_id( string $icon ): int {
		$decoded = json_decode( $icon, true );
		return is_array( $decoded ) && 'image' === ( $decoded['type'] ?? '' ) ? (int) ( $decoded['id'] ?? 0 ) : 0;
	}

	/**
	 * The address of an uploaded icon, or an empty string for the other kinds
	 * and for an image that's gone.
	 *
	 * @param string $icon Stored icon, as JSON.
	 */
	public static function icon_image_url( string $icon ): string {
		$image = self::icon_image_id( $icon );
		return $image > 0 ? (string) wp_get_attachment_image_url( $image, 'thumbnail' ) : '';
	}

	/**
	 * Loads the documents' uploaded icons in one go, for lists that show many.
	 *
	 * @param int[] $document_ids Documents whose meta is already loaded.
	 */
	public static function prime_icon_images( array $document_ids ): void {
		$images = array_filter(
			array_map(
				static fn( int $id ): int => self::icon_image_id( (string) get_post_meta( $id, self::META_KEY, true ) ),
				$document_ids
			)
		);
		if ( count( $images ) > 0 ) {
			_prime_post_caches( array_values( array_unique( $images ) ), false, true );
		}
	}

	/**
	 * Revisions need to carry document identity alongside post content.
	 *
	 * Core includes registered revisioned meta such as the icon automatically,
	 * but covers use the protected `_thumbnail_id` key behind `featured_media`.
	 * Add it for Cortext documents so visual history and restore stay aligned.
	 *
	 * @param string[] $keys      Revisioned meta keys.
	 * @param string   $post_type Post type slug.
	 * @return string[]
	 */
	public function revision_meta_keys( array $keys, string $post_type ): array {
		if ( ! post_type_supports( $post_type, 'cortext-document' ) ) {
			return $keys;
		}

		$keys[] = self::META_KEY;
		$keys[] = '_thumbnail_id';

		return array_values( array_unique( $keys ) );
	}

	public function register_revision_rest_fields(): void {
		foreach ( get_post_types( array( 'show_in_rest' => true ) ) as $post_type ) {
			if ( ! post_type_supports( $post_type, 'cortext-document' ) ) {
				continue;
			}

			register_rest_field(
				$post_type . '-revision',
				'featured_media',
				array(
					'get_callback' => static function ( array $revision ): int {
						return (int) get_post_meta( (int) ( $revision['id'] ?? 0 ), '_thumbnail_id', true );
					},
					'schema'       => array(
						'description' => __( 'The ID of the featured media for the revision.', 'cortext' ),
						'type'        => 'integer',
						'context'     => array( 'view', 'edit', 'embed' ),
					),
				)
			);
		}
	}

	/**
	 * Returns the canonical locked title block markup that should sit
	 * at the top of every cortext document. `with_identity_blocks` and
	 * `with_properties_block` add it to content that has no title. The
	 * public template prints no title of its own, so this block is the one
	 * that renders it there.
	 */
	public static function header_blocks_markup(): string {
		$attrs = array(
			// Render the title as the page <h1>; the block defaults to <h2>.
			'level' => 1,
			'lock'  => self::HEADER_LOCK,
		);

		$blocks = array(
			array(
				'blockName'    => 'core/post-title',
				'attrs'        => $attrs,
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			),
		);

		return serialize_blocks( $blocks );
	}

	/**
	 * Returns the locked `cortext/document-properties` block markup that sits
	 * right after the title on rows.
	 */
	public static function properties_block_markup(): string {
		return self::locked_block_markup( DocumentPropertiesBlock::BLOCK_NAME );
	}

	/**
	 * Returns the locked `cortext/document-icon` block markup that sits right
	 * before the title, as the editor saves it.
	 */
	public static function icon_block_markup(): string {
		return self::locked_block_markup( DocumentIconBlock::BLOCK_NAME );
	}

	/**
	 * Returns the locked `cortext/document-cover` block markup that opens the
	 * content, as the editor saves it. `align` stays out because `full` is
	 * its default.
	 */
	public static function cover_block_markup(): string {
		return self::locked_block_markup( DocumentCoverBlock::BLOCK_NAME );
	}

	private static function locked_block_markup( string $block_name ): string {
		return serialize_block(
			array(
				'blockName'    => $block_name,
				'attrs'        => array( 'lock' => self::HEADER_LOCK ),
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			)
		);
	}

	/**
	 * Adds the icon and cover blocks a document with that meta needs, in the
	 * editor's order: cover, icon, title, properties. Also adds the title and
	 * properties blocks when missing. Blocks already present stay where they
	 * are and the rest of the content keeps every byte. Writers that set the
	 * icon or cover meta without the editor open build content with this, so
	 * read-only and public views show them.
	 *
	 * @param string $content Unslashed post content.
	 * @param bool   $icon    Whether the document has an icon.
	 * @param bool   $cover   Whether the document has a cover.
	 */
	public static function with_identity_blocks( string $content, bool $icon, bool $cover ): string {
		$content = self::with_properties_block( $content );
		if ( null === self::title_block_bounds( $content ) ) {
			$content = self::header_blocks_markup() . $content;
		}
		if ( $icon && ! has_block( DocumentIconBlock::BLOCK_NAME, $content ) ) {
			$title_start = self::title_block_bounds( $content )[0];
			$content     = substr( $content, 0, $title_start ) . self::icon_block_markup() . substr( $content, $title_start );
		}
		if ( $cover && ! has_block( DocumentCoverBlock::BLOCK_NAME, $content ) ) {
			$content = self::cover_block_markup() . $content;
		}
		return $content;
	}

	/**
	 * Takes the icon or cover block out of the content, for a document whose
	 * icon or cover is removed without the editor open. The editor would show
	 * the empty block otherwise. The rest of the content keeps every byte.
	 *
	 * Both blocks are self-closing, and the serializer escapes `>` inside
	 * block attributes, so the comment ends at the first `/-->`.
	 *
	 * @param string $content    Unslashed post content.
	 * @param string $block_name `DocumentIconBlock::BLOCK_NAME` or `DocumentCoverBlock::BLOCK_NAME`.
	 */
	public static function without_identity_block( string $content, string $block_name ): string {
		return (string) preg_replace( '#<!--\s+wp:' . preg_quote( $block_name, '#' ) . '(?=[\s/])[^>]*/-->\n{0,2}#', '', $content );
	}

	/**
	 * Adds the properties block right after the title, leaving the rest of the
	 * content as stored. Content without a title gets both. Writers that skip
	 * `wp_insert_post` or replace a document's content build it with this.
	 *
	 * @param string $content Unslashed post content.
	 */
	public static function with_properties_block( string $content ): string {
		if ( has_block( DocumentPropertiesBlock::BLOCK_NAME, $content ) ) {
			return $content;
		}
		$title = self::title_block_bounds( $content );
		if ( null === $title ) {
			return self::header_blocks_markup() . self::properties_block_markup() . $content;
		}
		$title_end = $title[1];
		return substr( $content, 0, $title_end ) . self::properties_block_markup() . substr( $content, $title_end );
	}

	/**
	 * Byte offsets where the first `core/post-title` block in serialized
	 * content starts and ends, or null when there is none. Splicing at these
	 * offsets leaves the rest of the content byte for byte as stored.
	 *
	 * The serializer escapes `--` inside block attributes, so the first `-->`
	 * after the opener always closes the block comment.
	 *
	 * @param string $content Unslashed post content.
	 * @return array{0:int,1:int}|null Start and end offsets.
	 */
	private static function title_block_bounds( string $content ): ?array {
		if ( ! preg_match( '#<!--\s+wp:(?:core/)?post-title(?=[\s/]).*?(/)?-->#s', $content, $opener, PREG_OFFSET_CAPTURE ) ) {
			return null;
		}
		$opener_start = $opener[0][1];
		$opener_end   = $opener_start + strlen( $opener[0][0] );
		if ( ! empty( $opener[1][0] ) ) {
			return array( $opener_start, $opener_end );
		}
		if ( ! preg_match( '#<!--\s+/wp:(?:core/)?post-title\s+-->#', $content, $closer, PREG_OFFSET_CAPTURE, $opener_end ) ) {
			return null;
		}
		return array( $opener_start, $closer[0][1] + strlen( $closer[0][0] ) );
	}

	/**
	 * Adds the locked title and properties blocks to new Cortext documents,
	 * keeping whichever of them the content already has. Updates return
	 * unchanged.
	 *
	 * @param array $data    Slashed post data about to be inserted.
	 * @param array $postarr Original input passed to wp_insert_post.
	 */
	public function prepend_header_blocks( array $data, array $postarr ): array {
		$post_type = (string) ( $data['post_type'] ?? '' );
		if ( '' === $post_type || ! post_type_supports( $post_type, 'cortext-document' ) ) {
			return $data;
		}

		// Only seed on create; updates always carry an `ID`.
		if ( ! empty( $postarr['ID'] ) ) {
			return $data;
		}

		$content = wp_unslash( (string) ( $data['post_content'] ?? '' ) );
		$next    = self::with_identity_blocks( $content, false, false );
		if ( $next !== $content ) {
			$data['post_content'] = wp_slash( $next );
		}

		return $data;
	}

	/**
	 * Validates the JSON shape and returns a canonical JSON string. Anything
	 * we don't recognise collapses to '' so a malformed write reverts the
	 * surface to its fallback rather than persisting garbage.
	 *
	 * @param mixed $value Raw meta value coming in from REST or PHP.
	 */
	public static function sanitize( $value ): string {
		if ( ! is_string( $value ) || '' === $value ) {
			return '';
		}

		$decoded = json_decode( $value, true );
		if ( ! is_array( $decoded ) || empty( $decoded['type'] ) ) {
			return '';
		}

		switch ( $decoded['type'] ) {
			case 'emoji':
				$emoji = isset( $decoded['value'] ) ? (string) $decoded['value'] : '';
				// Accept any non-empty short string; emoji clusters can be
				// multiple code points (skin tone modifiers, ZWJ sequences).
				// Cap to 16 chars to keep meta storage bounded.
				if ( '' === $emoji || mb_strlen( $emoji ) > 16 ) {
					return '';
				}
				// JSON_UNESCAPED_UNICODE keeps emoji as literal characters
				// in the stored value. Without it, wp_json_encode emits
				// `\uXXXX` surrogate-pair escapes, and any wp_slash along
				// the REST path doubles the backslashes. By the time JS
				// parses the meta the escapes never reconstitute and the
				// emoji renders as raw text.
				return wp_json_encode(
					array(
						'type'  => 'emoji',
						'value' => $emoji,
					),
					JSON_UNESCAPED_UNICODE
				);

			case 'image':
				$id = isset( $decoded['id'] ) ? (int) $decoded['id'] : 0;
				if ( $id <= 0 ) {
					return '';
				}
				return wp_json_encode(
					array(
						'type' => 'image',
						'id'   => $id,
					)
				);

			case 'wp':
				$name = isset( $decoded['name'] ) ? (string) $decoded['name'] : '';
				// `@wordpress/icons` exports use camelCase or single-word
				// names. Restrict to letters/digits to keep meta clean.
				if ( '' === $name || ! preg_match( '/^[a-zA-Z][a-zA-Z0-9]*$/', $name ) ) {
					return '';
				}
				$payload = array(
					'type' => 'wp',
					'name' => $name,
				);
				// Optional color from the named palette. `default` is
				// treated as absent.
				$color = isset( $decoded['color'] ) ? (string) $decoded['color'] : '';
				if ( isset( self::ICON_COLORS[ $color ] ) ) {
					$payload['color'] = $color;
				}
				return wp_json_encode( $payload );

			case 'svg':
				$svg = SvgIcon::clean( $decoded );
				return null === $svg ? '' : (string) wp_json_encode( $svg );
		}

		return '';
	}
}
