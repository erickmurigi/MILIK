// Thin indeterminate bar shown over faded rows while a table's next page/filter loads.
// Inside a <thead>: <TableProgressBar colSpan={n} />. Elsewhere (div tables, cards): <TableProgressBar />.
const Bar = () => (
  <div className="milik-table-progress h-0.5 w-full overflow-hidden bg-[#0B3B2E]/15">
    <div className="h-full w-1/3 bg-[#F85A00]" />
  </div>
);

const TableProgressBar = ({ colSpan }) =>
  colSpan ? (
    <tr aria-hidden="true">
      <th colSpan={colSpan} className="p-0"><Bar /></th>
    </tr>
  ) : (
    <div aria-hidden="true"><Bar /></div>
  );

export default TableProgressBar;
