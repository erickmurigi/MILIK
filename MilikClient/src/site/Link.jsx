import { Link as RouterLink } from "react-router-dom";

// In-app links use the router; "/#section" links are plain anchors so the browser scrolls.
export default function Link({ href, ...props }) {
  if (href.includes("#")) return <a href={href} {...props} />;
  return <RouterLink to={href} {...props} />;
}
