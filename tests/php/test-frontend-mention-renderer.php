<?php
/**
 * Tests for Cortext\Frontend\MentionRenderer.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Frontend\MentionRenderer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use WorDBless\BaseTestCase;

final class Test_Frontend_Mention_Renderer extends BaseTestCase {

	private MentionRenderer $renderer;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		$this->renderer = new MentionRenderer();
		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_updates_title_and_permalink_snapshot(): void {
		$target = $this->create_document( 'Fresh title' );
		update_post_meta(
			$target,
			DocumentIdentity::META_KEY,
			wp_json_encode(
				array(
					'type'  => 'emoji',
					'value' => 'F',
				)
			)
		);
		$html = sprintf(
			'<p>See <a class="cortext-mention" data-crtxt-mention="%d" href="old">Old title</a>.</p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString( 'data-crtxt-mention="' . $target . '"', $rendered );
		$this->assertStringContainsString( 'data-crtxt-icon-emoji="F"', $rendered );
		$this->assertStringContainsString( 'data-crtxt-path="fresh-title-' . $target . '"', $rendered );
		$this->assertStringContainsString( 'href="' . esc_url( get_permalink( $target ) ) . '"', $rendered );
		$this->assertStringContainsString( '>Fresh title</a>', $rendered );
		$this->assertStringNotContainsString( 'cortext-mention__label', $rendered );
		$this->assertStringNotContainsString( 'Old title', $rendered );
	}

	public function test_renders_wordpress_icon_marker(): void {
		$target = $this->create_document( 'Icon target' );
		update_post_meta(
			$target,
			DocumentIdentity::META_KEY,
			wp_json_encode(
				array(
					'type'  => 'wp',
					'name'  => 'starFilled',
					'color' => 'yellow',
				)
			)
		);
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Old title</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString( 'data-crtxt-icon-wp="starFilled"', $rendered );
		$this->assertStringContainsString( 'style="--cortext-mention-icon-color: #eab308;"', $rendered );
	}

	public function test_renders_an_svg_icon_as_a_colored_mask(): void {
		$target = $this->create_document( 'Drawn icon' );
		update_post_meta(
			$target,
			DocumentIdentity::META_KEY,
			wp_json_encode(
				array(
					'type'    => 'svg',
					'viewBox' => '0 0 20 20',
					'paths'   => array( array( 'd' => 'M1 1h2v2z' ) ),
					'color'   => 'blue',
				)
			)
		);
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Old title</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringNotContainsString( 'data-crtxt-icon-image', $rendered, 'It is a mask like a library glyph, so it takes a color.' );
		$this->assertStringContainsString(
			"style=\"--cortext-mention-icon-mask: url('data:image/svg+xml," . rawurlencode( '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false"><path d="M1 1h2v2z"/></svg>' ) . "'); --cortext-mention-icon-color: #3b82f6;\"",
			$rendered
		);
	}

	public function test_only_documents_outside_the_tree_get_the_row_icon(): void {
		$page_id = $this->create_document( 'Page' );
		$row_id  = $this->create_document( 'Row' );
		DocumentPlacement::place_outside_tree( $row_id );
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Page</a> <a class="cortext-mention" data-crtxt-mention="%d" href="old">Row</a></p>',
			$page_id,
			$row_id
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertSame( 1, substr_count( $rendered, 'data-crtxt-icon-wp="listItem"' ) );
		$this->assertMatchesRegularExpression( '/data-crtxt-mention="' . $row_id . '"[^>]*data-crtxt-icon-wp="listItem"/', $rendered );
	}

	public function test_deleted_target_renders_saved_label_as_missing_mention(): void {
		$target = $this->create_document( 'Gone' );
		wp_delete_post( $target, true );
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Snapshot</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString(
			'<span class="cortext-mention cortext-mention--missing">Snapshot</span>',
			$rendered
		);
		$this->assertStringNotContainsString( '<a class="cortext-mention"', $rendered );
	}

	public function test_trashed_target_renders_saved_label_as_missing_mention(): void {
		$target = $this->create_document( 'Trashed' );
		wp_trash_post( $target );
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Snapshot</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString(
			'<span class="cortext-mention cortext-mention--missing">Snapshot</span>',
			$rendered
		);
		$this->assertStringNotContainsString( '<a class="cortext-mention"', $rendered );
	}

	public function test_archived_target_renders_saved_label_as_missing_mention(): void {
		$target = $this->create_document( 'Archived' );
		wp_update_post(
			array(
				'ID'          => $target,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Snapshot</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString(
			'<span class="cortext-mention cortext-mention--missing">Snapshot</span>',
			$rendered
		);
		$this->assertStringNotContainsString( '<a class="cortext-mention"', $rendered );
	}

	public function test_non_document_target_renders_saved_label_as_missing_mention(): void {
		$target = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Regular post',
			)
		);
		$html   = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Snapshot</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString(
			'<span class="cortext-mention cortext-mention--missing">Snapshot</span>',
			$rendered
		);
	}

	public function test_unreadable_private_target_renders_saved_label_as_missing_mention(): void {
		$target = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Secret title',
				'post_name'   => 'secret-title',
			)
		);
		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Snapshot</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString(
			'<span class="cortext-mention cortext-mention--missing">Snapshot</span>',
			$rendered
		);
		$this->assertStringNotContainsString( 'Secret title', $rendered );
	}

	public function test_content_without_mentions_is_unchanged(): void {
		$html = '<p>No mention here.</p>';

		$this->assertSame( $html, $this->renderer->refresh_mentions( $html ) );
	}

	private function create_document( string $title ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => $title,
				'post_name'   => sanitize_title( $title ),
			)
		);
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
