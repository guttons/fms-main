import React from 'react';

export interface StockIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  strokeWidth?: number | string;
}

export const StockIcon: React.FC<StockIconProps> = ({
  className = "w-5 h-5",
  size,
  strokeWidth = 1.75,
  ...props
}) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      width={size}
      height={size}
      className={className}
      {...props}
    >
      {/* Base platform */}
      <rect x="1.5" y="19" width="21" height="2.5" rx="0.5" />
      
      {/* Left tank */}
      <path d="M2.5 19V9.5C5 8.2 8.5 8.2 11 9.5" />
      
      {/* Fuel droplet in left tank */}
      <path d="M6.75 11.5c-1.2 1.6-1.75 2.6-1.75 3.5a1.75 1.75 0 0 0 3.5 0c0-.9-.55-1.9-1.75-3.5z" />
      
      {/* Right tank (shared left wall, domed roof, right wall) */}
      <path d="M11 19V5.5C14 4.2 18.5 4.2 21.5 5.5V19" />
      
      {/* Ladder shaft rails */}
      <path d="M17.2 4.8V19" />
      <path d="M19.8 5.1V19" />
      
      {/* Ladder rungs */}
      <path d="M17.2 7.2h2.6" />
      <path d="M17.2 9.5h2.6" />
      <path d="M17.2 11.8h2.6" />
      <path d="M17.2 14.1h2.6" />
      <path d="M17.2 16.4h2.6" />
    </svg>
  );
};

export const OldFuelFarmIcon: React.FC<StockIconProps> = ({
  className = "w-5 h-5",
  size,
  strokeWidth = 1.75,
  ...props
}) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      width={size}
      height={size}
      className={className}
      {...props}
    >
      {/* Base platform */}
      <rect x="1.5" y="19" width="21" height="2.5" rx="0.5" />

      {/* Left classic cylindrical tank */}
      <path d="M2.5 19V10.5C4.8 9.2 8.2 9.2 10.5 10.5V19" />
      {/* Horizontal tank rib lines on left tank */}
      <path d="M4.5 13.5h4" />
      <path d="M4.5 16h4" />

      {/* Connecting overhead manifold pipe */}
      <path d="M6.5 9.5V6.5h11v3" />

      {/* Right classic cylindrical tank */}
      <path d="M13.5 19V10.5C15.8 9.2 19.2 9.2 21.5 10.5V19" />
      {/* Fuel droplet in right tank */}
      <path d="M17.5 12.2c-1.1 1.45-1.6 2.35-1.6 3.15a1.6 1.6 0 0 0 3.2 0c0-.8-.5-1.7-1.6-3.15z" />
    </svg>
  );
};

export const TankFarmIcon = StockIcon;
export default StockIcon;
