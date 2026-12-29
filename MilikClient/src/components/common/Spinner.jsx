// Kept so existing imports keep working — every spinner is now the Milik loader.
// sm = small ring for buttons and inline text; md/lg = ring with the Milik mark.
import MilikLoader from "./MilikLoader";

const Spinner = ({ size = "md", className = "" }) => <MilikLoader size={size} className={className} />;

export default Spinner;
