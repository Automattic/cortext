<?php
/**
 * Minimal template for public-facing Cortext pages.
 *
 * Plugin-owned so it works regardless of the active theme.
 * `the_content()` triggers `do_blocks()`, rendering any Cortext
 * blocks (and core blocks) embedded in the page.
 *
 * @package Cortext
 */

defined( 'ABSPATH' ) || exit;

// The page renders before the head, as WordPress's block templates do: with
// block assets loaded on demand, the head prints a theme's styles for a
// block only once that block has rendered, so a quote rendered after it
// would miss the theme's look.
ob_start();
while ( have_posts() ) :
	the_post();
	?>
	<article id="post-<?php the_ID(); ?>">
		<?php
		// The title comes from the locked `core/post-title` block that
		// `DocumentIdentity::prepend_header_blocks` keeps at the top of
		// `post_content`, so `the_content()` renders it. The template
		// adds no separate `the_title()`; that would print it twice.
		?>
		<div class="cortext-public-page__body is-layout-constrained">
			<?php the_content(); ?>
		</div>
	</article>
	<?php
endwhile;
$cortext_page = (string) ob_get_clean();

?>
<!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<?php wp_head(); ?>
</head>
<body <?php body_class( 'cortext-public-page' ); ?>>
<?php wp_body_open(); ?>

<main class="cortext-public-page__content">
	<?php echo $cortext_page; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Rendered above by the_content(). ?>
</main>

<?php wp_footer(); ?>
</body>
</html>
