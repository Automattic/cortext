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
		remove_all_filters( 'cortext_public_person_mentions' );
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

	public function test_link_mention_gets_its_icon_and_stays_a_link(): void {
		$html = '<p>Read <a class="cortext-link-mention" href="https://example.com/post" data-crtxt-link-icon="https://example.com/favicon.ico?v=2">Post title</a>.</p>';

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString( 'href="https://example.com/post"', $rendered );
		$this->assertStringContainsString( 'style="--cortext-link-mention-icon: url(&quot;https://example.com/favicon.ico?v=2&quot;);"', $rendered );
		$this->assertStringContainsString( '>Post title</a>', $rendered );
		$this->assertStringNotContainsString( 'data-crtxt-mention', $rendered );
	}

	public function test_link_mention_drops_an_icon_that_is_not_a_web_address(): void {
		$html = '<p><a class="cortext-link-mention" href="https://example.com/" data-crtxt-link-icon="javascript:alert(1)">Example</a></p>';

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringNotContainsString( 'data-crtxt-link-icon', $rendered );
		$this->assertStringNotContainsString( 'style=', $rendered );
		$this->assertStringContainsString( '>Example</a>', $rendered );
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

	public function test_a_row_without_an_icon_is_drawn_as_a_page(): void {
		$page_id = $this->create_document( 'Page' );
		$row_id  = $this->create_document( 'Row' );
		DocumentPlacement::place_outside_tree( $row_id );
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Page</a> <a class="cortext-mention" data-crtxt-mention="%d" href="old">Row</a></p>',
			$page_id,
			$row_id
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString( 'data-crtxt-mention="' . $row_id . '"', $rendered );
		$this->assertStringNotContainsString( 'data-crtxt-icon', $rendered );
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
		wp_set_current_user( $this->create_user( 'administrator' ) );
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
		wp_set_current_user( $this->create_user( 'administrator' ) );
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

	public function test_documents_the_viewer_cannot_open_do_not_show_their_title(): void {
		foreach ( array( 'private', 'draft', Documents::STATUS_ARCHIVED, 'trash' ) as $status ) {
			$target = (int) wp_insert_post(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => $status,
					'post_title'  => 'Secret title',
				)
			);
			// The editor keeps the saved label up to date with the title.
			$html = sprintf(
				'<p>Ask <a class="cortext-mention" data-crtxt-mention="%d" href="old">Secret title</a> first</p>',
				$target
			);

			foreach ( array( 0, $this->create_user( 'subscriber' ) ) as $user_id ) {
				wp_set_current_user( $user_id );
				$this->assertSame(
					'<p>Ask <span class="cortext-mention cortext-mention--private">Private document</span> first</p>',
					$this->renderer->refresh_mentions( $html ),
					$status
				);
			}
		}
	}

	public function test_readable_private_target_shows_its_plain_title(): void {
		$target = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => "Don't panic",
				'post_name'   => 'dont-panic',
			)
		);
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Snapshot</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		// Without the prefix, through the same filters, so the quote curls.
		$this->assertStringContainsString( '>Don&#8217;t panic</a>', $rendered );
		$this->assertStringNotContainsString( 'Private', $rendered );
	}

	public function test_logged_out_visitors_see_published_targets(): void {
		$target = $this->create_document( 'Public title' );
		wp_set_current_user( 0 );
		$html = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%d" href="old">Snapshot</a></p>',
			$target
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString( '>Public title</a>', $rendered );
		$this->assertStringNotContainsString( 'cortext-mention--missing', $rendered );
	}

	public function test_content_without_mentions_is_unchanged(): void {
		$html = '<p>No mention here.</p>';

		$this->assertSame( $html, $this->renderer->refresh_mentions( $html ) );
	}

	public function test_person_mention_shows_current_name_and_avatar(): void {
		update_option( 'show_avatars', 1 );
		$person = $this->create_user( 'editor', 'Jane Renamed' );

		$rendered = $this->renderer->refresh_mentions( $this->person_markup( $person, 'Jane Old' ) );

		$this->assertStringContainsString( 'data-crtxt-user="' . $person . '"', $rendered );
		$this->assertStringContainsString( '>Jane Renamed</span>', $rendered );
		$this->assertStringContainsString( 'cortext-person-mention--with-avatar', $rendered );
		$this->assertStringContainsString( '--cortext-mention-avatar: url(', $rendered );
		$this->assertStringNotContainsString( 'Jane Old', $rendered );
	}

	public function test_person_mention_skips_avatar_when_site_hides_avatars(): void {
		update_option( 'show_avatars', 0 );
		$person = $this->create_user( 'editor', 'Jane' );

		$rendered = $this->renderer->refresh_mentions( $this->person_markup( $person, 'Jane' ) );

		$this->assertStringNotContainsString( '--cortext-mention-avatar', $rendered );
		$this->assertStringNotContainsString( '--with-avatar', $rendered );
		$this->assertStringContainsString( '>Jane</span>', $rendered );
	}

	public function test_person_mention_name_mode_drops_avatar(): void {
		update_option( 'show_avatars', 1 );
		add_filter( 'cortext_public_person_mentions', static fn() => 'name' );
		$person = $this->create_user( 'editor', 'Jane Renamed' );

		$rendered = $this->renderer->refresh_mentions( $this->person_markup( $person, 'Jane Old' ) );

		$this->assertStringNotContainsString( '--cortext-mention-avatar', $rendered );
		$this->assertStringNotContainsString( '--with-avatar', $rendered );
		$this->assertStringContainsString( '>Jane Renamed</span>', $rendered );
	}

	public function test_person_mention_text_mode_keeps_saved_markup(): void {
		add_filter( 'cortext_public_person_mentions', static fn() => 'text' );
		$person = $this->create_user( 'editor', 'Jane Renamed' );
		$html   = $this->person_markup( $person, 'Jane Old' );

		$this->assertSame( $html, $this->renderer->refresh_mentions( $html ) );
	}

	public function test_unknown_mode_falls_back_to_avatar(): void {
		update_option( 'show_avatars', 1 );
		add_filter( 'cortext_public_person_mentions', static fn() => 'nonsense' );
		$person = $this->create_user( 'editor', 'Jane' );

		$rendered = $this->renderer->refresh_mentions( $this->person_markup( $person, 'Jane' ) );

		$this->assertStringContainsString( '--cortext-mention-avatar', $rendered );
	}

	public function test_deleted_person_keeps_saved_name_as_missing(): void {
		$html = $this->person_markup( 987654, 'Gone <b>Person</b>' );

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString( 'cortext-person-mention--missing', $rendered );
		$this->assertStringContainsString( '>Gone Person</span>', $rendered );
	}

	public function test_person_who_left_the_workspace_renders_as_missing(): void {
		$person = $this->create_user( 'subscriber', 'Former Member' );

		$rendered = $this->renderer->refresh_mentions( $this->person_markup( $person, 'Old Name' ) );

		$this->assertStringContainsString( 'cortext-person-mention--missing', $rendered );
		$this->assertStringContainsString( '>Old Name</span>', $rendered );
		$this->assertStringNotContainsString( 'Former Member', $rendered );
	}

	public function test_person_mention_with_a_nested_format_keeps_the_markup_balanced(): void {
		update_option( 'show_avatars', 0 );
		$person = $this->create_user( 'editor', 'Jane' );
		$html   = sprintf(
			'<p><span class="note"><span class="cortext-person-mention" data-crtxt-user="%d"><span style="text-decoration:underline">J</span></span> after</span></p>',
			$person
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertSame(
			sprintf(
				'<p><span class="note"><span class="cortext-person-mention" data-crtxt-user="%d">Jane</span> after</span></p>',
				$person
			),
			$rendered
		);
	}

	public function test_person_and_document_mentions_render_side_by_side(): void {
		$person = $this->create_user( 'editor', 'Jane' );
		$target = $this->create_document( 'Plan' );
		$html   = sprintf(
			'<p><a class="cortext-mention" data-crtxt-mention="%1$d" href="old">Old</a> and %2$s</p>',
			$target,
			$this->person_markup( $person, 'J' )
		);

		$rendered = $this->renderer->refresh_mentions( $html );

		$this->assertStringContainsString( '>Plan</a>', $rendered );
		$this->assertStringContainsString( '>Jane</span>', $rendered );
	}

	private function person_markup( int $user_id, string $name ): string {
		return sprintf(
			'<span class="cortext-person-mention" data-crtxt-user="%d">%s</span>',
			$user_id,
			$name
		);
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

	private function create_user( string $role, string $display_name = '' ): int {
		return (int) wp_insert_user(
			array(
				'user_login'   => uniqid( 'cortext_', false ),
				'user_pass'    => 'password',
				'role'         => $role,
				'display_name' => $display_name,
			)
		);
	}
}
